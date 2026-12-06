// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {CerebrOracle} from "../../src/oracle/CerebrOracle.sol";
import {ModelBounty} from "../../src/bounty/ModelBounty.sol";
import {AgentLauncher} from "../../src/launcher/AgentLauncher.sol";
import {PolicyAgent} from "../../src/launcher/PolicyAgent.sol";
import {GuardFactory} from "../../src/guard/GuardFactory.sol";
import {GuardedWallet} from "../../src/guard/GuardedWallet.sol";
import {ICerebrCircuits} from "../../src/oracle/ICerebrCircuits.sol";
import {MockUSDT} from "./mocks/MockUSDT.sol";
import {GoNoGo} from "../agent/AgentMocks.sol";

/// @notice Fork tests against the real Cerebr processor on X Layer (read-only fork, nothing is broadcast).
///         Skipped unless FORK_XLAYER=1. RPC: FORK_RPC (default https://rpc.xlayer.tech, or point it at a
///         local anvil fork such as http://127.0.0.1:8545).
///           FORK_XLAYER=1 forge test --match-path 'test/accelerate/Accelerate.fork.t.sol' -vv
interface ITapeout {
    function TAPEOUT_FEE() external view returns (uint256);
    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256);
}

contract AccelerateForkTest is Test {
    ICerebrCircuits constant CEREBR = ICerebrCircuits(0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF);
    uint256 constant AND = 1;
    uint256 constant OR = 2;
    uint256 constant GO_NO_GO = 8;

    bool live;
    MockUSDT usdt;
    address treasury = makeAddr("treasury");
    address alice = makeAddr("alice");
    address creator;

    function setUp() public {
        if (!vm.envOr("FORK_XLAYER", false)) return;
        vm.createSelectFork(vm.envOr("FORK_RPC", string("https://rpc.xlayer.tech")));
        require(block.chainid == 196, "not X Layer");
        live = true;
        usdt = new MockUSDT(); // a local stand-in, so no real USDT holder is needed
        creator = CEREBR.ownerOf(AND);
    }

    modifier onlyFork() {
        if (!live) {
            vm.skip(true);
            return;
        }
        _;
    }

    function test_fork_oracleAskAnd() public onlyFork {
        CerebrOracle o = new CerebrOracle(address(CEREBR), address(usdt), treasury, 1000);
        vm.prank(creator);
        o.setPrice(AND, 10_000); // 0.01 USDT
        vm.warp(block.timestamp + o.PRICE_DELAY()); // a price increase takes effect after the delay
        usdt.mint(alice, 1e6);
        vm.startPrank(alice);
        usdt.approve(address(o), 1e6);
        o.deposit(1e6);
        for (uint8 x; x < 4; ++x) {
            bytes memory out = o.ask(AND, abi.encodePacked(bytes1(x)), 10_000);
            assertEq(out, abi.encodePacked(bytes1(x == 3 ? 1 : 0)));
        }
        vm.stopPrank();
        assertEq(o.earnings(creator), 4 * 9_000);
        assertEq(o.earnings(treasury), 4 * 1_000);
        (uint64 calls, uint256 rev) = o.stats(AND);
        assertEq(calls, 4);
        assertEq(rev, 40_000);

        vm.prank(alice);
        uint256 g = gasleft();
        o.ask(AND, hex"03", 10_000);
        emit log_named_uint("fork gas ask #1 AND (paid)", g - gasleft());
    }

    function test_fork_oracleAskGoNoGo() public onlyFork {
        CerebrOracle o = new CerebrOracle(address(CEREBR), address(usdt), treasury, 1000);
        for (uint8 x; x < 32; ++x) {
            bytes memory out = o.ask(GO_NO_GO, abi.encodePacked(bytes1(x)), 0);
            assertEq(out.length, 1);
            assertEq(uint8(out[0]), GoNoGo.fire(x));
            assertEq(o.askView(GO_NO_GO, abi.encodePacked(bytes1(x))), out);
        }
        uint256 g = gasleft();
        o.ask(GO_NO_GO, hex"07", 0);
        emit log_named_uint("fork gas ask #8 Go/No-Go (free)", g - gasleft());
    }

    function _andCases() internal pure returns (bytes[] memory ins, bytes[] memory exp) {
        ins = new bytes[](4);
        exp = new bytes[](4);
        for (uint8 x; x < 4; ++x) {
            ins[x] = abi.encodePacked(bytes1(x));
            exp[x] = abi.encodePacked(bytes1(x == 3 ? 1 : 0));
        }
    }

    function test_fork_bountyAnd() public onlyFork {
        ModelBounty mb = new ModelBounty(address(CEREBR), address(usdt));
        (bytes[] memory ins, bytes[] memory exp) = _andCases();
        usdt.mint(alice, 5e6);
        vm.startPrank(alice);
        usdt.approve(address(mb), 5e6);
        uint256 id = mb.post(2, 1, 100, ins, exp, 5e6, uint64(block.timestamp + 1 days), "2-input AND");
        vm.stopPrank();

        (bool ok, uint256 ff) = mb.check(id, AND);
        assertTrue(ok);
        assertEq(ff, type(uint256).max);
        (ok, ff) = mb.check(id, OR);
        assertFalse(ok);
        assertEq(ff, 1);
        (ok,) = mb.check(id, GO_NO_GO); // wrong shape
        assertFalse(ok);

        // The owner of #1 claims it with commit-reveal on the netlist hash, then finalizes after the window.
        bytes32 salt = keccak256("fork");
        bytes32 nh = mb.netlistHashOf(AND);
        assertEq(nh, keccak256(CEREBR.netlist(AND)));
        bytes32 c = mb.commitmentOf(id, nh, creator, salt);
        vm.prank(creator);
        mb.commit(id, c, 0);
        vm.roll(block.number + 1);
        vm.prank(creator);
        uint256 g = gasleft();
        mb.reveal(id, AND, salt);
        emit log_named_uint("fork gas reveal #1 AND (4 cases)", g - gasleft());
        vm.warp(block.timestamp + mb.CHALLENGE_WINDOW() + 1);
        mb.finalize(id);
        assertEq(mb.claimable(creator), 5e6);
        vm.prank(creator);
        mb.claim(creator);
        assertEq(usdt.balanceOf(creator), 5e6);
    }

    /// Circuit #5 is REF-composed (three REFs into this processor), so its reveal exercises the netlist walk.
    function test_fork_bountyRefComposedCircuit() public onlyFork {
        uint256 refC = 5;
        bytes memory nl = CEREBR.netlist(refC);
        assertEq(uint8(nl[0]), 2); // starts with a REF
        ModelBounty mb = new ModelBounty(address(CEREBR), address(usdt));
        bytes[] memory ins = new bytes[](4);
        bytes[] memory exp = new bytes[](4);
        for (uint8 x; x < 4; ++x) {
            ins[x] = abi.encodePacked(bytes1(x));
            exp[x] = CEREBR.eval(refC, ins[x]);
        }
        usdt.mint(alice, 1e6);
        vm.startPrank(alice);
        usdt.approve(address(mb), 1e6);
        uint256 id = mb.post(2, 1, 6, ins, exp, 1e6, uint64(block.timestamp + 1 days), "same as #5");
        vm.stopPrank();
        address owner5 = CEREBR.ownerOf(refC);
        bytes32 salt = keccak256("ref");
        bytes32 c = mb.commitmentOf(id, keccak256(nl), owner5, salt);
        // refBound 0 is not enough for a netlist with REFs.
        vm.prank(owner5);
        mb.commit(id, c, 0);
        vm.roll(block.number + 1);
        // #5 = REF #2, REF #3, REF #1
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.RefAfterCommit.selector, uint256(2), uint256(0)));
        vm.prank(owner5);
        mb.reveal(id, refC, salt);
        bytes32 salt2 = keccak256("ref2");
        bytes32 c2 = mb.commitmentOf(id, keccak256(nl), owner5, salt2);
        vm.prank(owner5);
        mb.commit(id, c2, uint64(refC - 1));
        vm.roll(block.number + 1);
        vm.prank(owner5);
        mb.reveal(id, refC, salt2);
        (,,,,,,, address winner, uint256 wc,,) = mb.bounty(id);
        assertEq(winner, owner5);
        assertEq(wc, refC);
    }

    /// The REF-wrapper theft on the real processor: the solver commits to a REF-only AND (REF #1), tapes it out,
    /// a thief tapes out a REF-only wrapper of the solver's circuit and reveals first; the solver's earlier
    /// commit replaces the thief during the challenge window and the solver is paid. REFs burn no transistors,
    /// so both tape-outs only pay the TapeOut fee.
    function test_fork_refWrapperTheft_realTapeout() public onlyFork {
        address solver = makeAddr("solver");
        address thief = makeAddr("thief");
        ModelBounty mb = new ModelBounty(address(CEREBR), address(usdt));
        uint256 id = _postAndBounty(mb, 100);

        // 1. The solver commits to a REF-only AND, then tapes it out a block later.
        bytes memory nl = _ref2(AND);
        uint64 solverBlock = _commitAs(mb, id, nl, solver, keccak256("solver"), uint64(AND));
        vm.roll(block.number + 1);
        uint256 s = _tapeoutAs(solver, nl);
        assertEq(keccak256(CEREBR.netlist(s)), keccak256(nl));

        // 2. The thief wraps the public solution, commits, and reveals first.
        vm.roll(block.number + 1);
        bytes memory wrap = _ref2(s);
        uint256 w = _tapeoutAs(thief, wrap);
        _commitAs(mb, id, wrap, thief, keccak256("thief"), uint64(w));
        vm.roll(block.number + 1);
        vm.prank(thief);
        mb.reveal(id, w, keccak256("thief"));
        (,,,,,,, address winner,,,) = mb.bounty(id);
        assertEq(winner, thief);

        // 3. The solver's earlier commit takes over; finalize pays the solver.
        vm.prank(solver);
        mb.reveal(id, s, keccak256("solver"));
        (,,,,,,, winner,,,) = mb.bounty(id);
        assertEq(winner, solver);
        (uint64 wcb,) = mb.challenge(id);
        assertEq(wcb, solverBlock);
        vm.warp(block.timestamp + mb.CHALLENGE_WINDOW() + 1);
        mb.finalize(id);
        vm.prank(solver);
        mb.claim(solver);
        assertEq(usdt.balanceOf(solver), 5e6);
        assertEq(usdt.balanceOf(thief), 0);
        assertEq(mb.claimable(thief), 0);
    }

    function _postAndBounty(ModelBounty mb, uint32 maxGates) internal returns (uint256 id) {
        (bytes[] memory ins, bytes[] memory exp) = _andCases();
        usdt.mint(alice, 5e6);
        vm.startPrank(alice);
        usdt.approve(address(mb), 5e6);
        id = mb.post(2, 1, maxGates, ins, exp, 5e6, uint64(block.timestamp + 1 days), "2-input AND");
        vm.stopPrank();
    }

    /// @dev A 2-in, 1-out REF to `target` on the Cerebr processor (inputs are signals 2 and 3).
    function _ref2(uint256 target) internal pure returns (bytes memory) {
        return abi.encodePacked(bytes1(0x02), address(CEREBR), uint64(target), uint8(2), uint8(1), uint24(2), uint24(3));
    }

    function _commitAs(ModelBounty mb, uint256 id, bytes memory nl, address who, bytes32 salt, uint64 refBound)
        internal
        returns (uint64)
    {
        bytes32 c = mb.commitmentOf(id, keccak256(nl), who, salt);
        vm.prank(who);
        mb.commit(id, c, refBound);
        return uint64(block.number);
    }

    function _tapeoutAs(address who, bytes memory nl) internal returns (uint256) {
        ITapeout tape = ITapeout(address(CEREBR));
        uint256 fee = tape.TAPEOUT_FEE();
        vm.deal(who, 1 ether);
        vm.prank(who);
        return tape.tapeout{value: fee}(nl, 2, 1);
    }

    function test_fork_policyAgentGoNoGo() public onlyFork {
        AgentLauncher l = new AgentLauncher(address(CEREBR));
        address keeper = makeAddr("keeper");
        vm.prank(alice);
        PolicyAgent a = PolicyAgent(l.launch(GO_NO_GO, keeper, "go/no-go fork"));
        vm.prank(keeper);
        assertEq(a.act(hex"07"), abi.encodePacked(bytes1(GoNoGo.fire(7))));
        vm.prank(alice);
        assertEq(a.act(hex"19"), abi.encodePacked(bytes1(GoNoGo.fire(0x19))));
        assertEq(a.decisions(), 2);
        assertEq(l.agentsOf(alice).length, 1);
    }

    function test_fork_guardRejectsTwoInputPolicy() public onlyFork {
        // #1 AND has 2 inputs; a guard policy needs exactly 3 (allowlisted, under per-tx, under daily).
        GuardFactory f = new GuardFactory(address(CEREBR));
        vm.expectRevert(GuardedWallet.BadPolicy.selector);
        f.create(alice, AND, address(usdt), 1e6, 5e6);
    }
}
