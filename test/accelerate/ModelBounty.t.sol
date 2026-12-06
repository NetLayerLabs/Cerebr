// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ModelBounty} from "../../src/bounty/ModelBounty.sol";
import {MockCircuits} from "./mocks/MockCircuits.sol";
import {MockUSDT, BlocklistUSDT} from "./mocks/MockUSDT.sol";

contract ModelBountyTest is Test {
    MockCircuits circuits;
    MockUSDT usdt;
    ModelBounty mb;

    address poster = makeAddr("poster");
    address solver = makeAddr("solver");
    address thief = makeAddr("thief");
    uint256 andId; // owned by solver
    uint256 orId; // owned by solver
    uint256 wideId; // 3-in AND owned by solver
    uint256 latchId;
    uint256 thiefAnd; // identical AND owned by thief

    bytes32 constant SALT = keccak256("salt");
    bytes32 constant THIEF_SALT = keccak256("thief");
    uint32 constant MAX_GATES = 100;

    event Revealed(
        uint256 indexed bountyId,
        address indexed solver,
        uint256 indexed circuitId,
        uint64 commitBlock,
        uint64 challengeEnds,
        address replaced
    );

    function setUp() public {
        vm.warp(1_800_000_000);
        vm.roll(100);
        circuits = new MockCircuits();
        usdt = new MockUSDT();
        mb = new ModelBounty(address(circuits), address(usdt));
        andId = circuits.add(solver, 2, 1, 0, MockCircuits.Fn.And);
        orId = circuits.add(solver, 2, 1, 0, MockCircuits.Fn.Or);
        wideId = circuits.add(solver, 3, 1, 0, MockCircuits.Fn.And);
        latchId = circuits.add(solver, 2, 1, 1, MockCircuits.Fn.And);
        thiefAnd = circuits.add(thief, 2, 1, 0, MockCircuits.Fn.And);
        usdt.mint(poster, 1_000e6);
        vm.prank(poster);
        usdt.approve(address(mb), type(uint256).max);
    }

    // ------------------------------------------------------------------ helpers

    function _andCases() internal pure returns (bytes[] memory ins, bytes[] memory exp) {
        ins = new bytes[](4);
        exp = new bytes[](4);
        for (uint8 x; x < 4; ++x) {
            ins[x] = abi.encodePacked(bytes1(x));
            exp[x] = abi.encodePacked(bytes1(x == 3 ? 1 : 0));
        }
    }

    function _postAnd(uint256 reward) internal returns (uint256 id) {
        (bytes[] memory ins, bytes[] memory exp) = _andCases();
        vm.prank(poster);
        id = mb.post(2, 1, MAX_GATES, ins, exp, reward, uint64(block.timestamp + 7 days), "2-input AND");
    }

    /// @dev REF on the mock circuits contract: 02 cpu:20B id:u64 nIns:u8 nOut:u8 ins:u24*nIns (inputs 2 and 3).
    function _ref2(address cpu, uint256 target) internal pure returns (bytes memory) {
        return abi.encodePacked(bytes1(0x02), cpu, uint64(target), uint8(2), uint8(1), uint24(2), uint24(3));
    }

    function _commitNetlist(uint256 id, bytes memory nl, address who, bytes32 salt, uint64 refBound) internal {
        bytes32 c = mb.commitmentOf(id, keccak256(nl), who, salt);
        assertEq(c, keccak256(abi.encode(id, keccak256(nl), who, salt)));
        vm.prank(who);
        mb.commit(id, c, refBound);
    }

    function _commit(uint256 id, uint256 circuitId, address who) internal {
        _commitNetlist(id, circuits.netlist(circuitId), who, SALT, 0);
    }

    function _reveal(uint256 id, uint256 circuitId, address who, bytes32 salt) internal {
        vm.prank(who);
        mb.reveal(id, circuitId, salt);
    }

    /// @dev Finalize after the window, then the winner claims to itself.
    function _finalizeAfterWindow(uint256 id) internal {
        (, uint64 ends) = mb.challenge(id);
        vm.warp(ends + 1);
        mb.finalize(id);
        (,,,,,,, address winner,,,) = mb.bounty(id);
        vm.prank(winner);
        mb.claim(winner);
    }

    // ------------------------------------------------------------------ post

    function test_post_escrowsAndStores() public {
        uint256 id = _postAnd(50e6);
        assertEq(id, 0);
        assertEq(mb.bountyCount(), 1);
        assertEq(usdt.balanceOf(address(mb)), 50e6);
        (
            address p,
            uint32 nIn,
            uint32 nOut,
            uint32 maxGates,
            uint256 reward,,
            bool solved,
            address winner,,
            uint256 cc,
            string memory spec
        ) = mb.bounty(id);
        assertEq(p, poster);
        assertEq(nIn, 2);
        assertEq(nOut, 1);
        assertEq(maxGates, MAX_GATES);
        assertEq(reward, 50e6);
        assertFalse(solved);
        assertEq(winner, address(0));
        assertEq(cc, 4);
        assertEq(spec, "2-input AND");
        assertEq(uint8(mb.status(id)), uint8(ModelBounty.Status.Open));
        (bytes memory i3, bytes memory e3) = mb.caseAt(id, 3);
        assertEq(i3, hex"03");
        assertEq(e3, hex"01");
    }

    function test_post_validation() public {
        (bytes[] memory ins, bytes[] memory exp) = _andCases();
        uint64 dl = uint64(block.timestamp + 1 days);
        vm.startPrank(poster);
        vm.expectRevert(ModelBounty.BadShape.selector);
        mb.post(0, 1, 10, ins, exp, 1, dl, "");
        vm.expectRevert(ModelBounty.BadShape.selector);
        mb.post(2, 257, 10, ins, exp, 1, dl, "");
        vm.expectRevert(ModelBounty.BadMaxGates.selector);
        mb.post(2, 1, 0, ins, exp, 1, dl, "");
        vm.expectRevert(ModelBounty.ZeroReward.selector);
        mb.post(2, 1, 10, ins, exp, 0, dl, "");
        vm.expectRevert(ModelBounty.BadDeadline.selector);
        mb.post(2, 1, 10, ins, exp, 1, uint64(block.timestamp), "");
        vm.expectRevert(ModelBounty.BadCases.selector);
        mb.post(2, 1, 10, new bytes[](0), new bytes[](0), 1, dl, "");
        vm.expectRevert(ModelBounty.BadCases.selector);
        mb.post(2, 1, 10, ins, new bytes[](3), 1, dl, "");
        vm.expectRevert(ModelBounty.BadCases.selector);
        mb.post(2, 1, 10, new bytes[](257), new bytes[](257), 1, dl, "");
        // expected with a bit above nOut is unsatisfiable
        exp[0] = hex"02";
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.BadCase.selector, 0));
        mb.post(2, 1, 10, ins, exp, 1, dl, "");
        exp[0] = hex"00";
        ins[2] = hex"0200"; // wrong length
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.BadCase.selector, 2));
        mb.post(2, 1, 10, ins, exp, 1, dl, "");
        ins[2] = hex"06"; // bit 2 set with nIn = 2
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.BadCase.selector, 2));
        mb.post(2, 1, 10, ins, exp, 1, dl, "");
        vm.stopPrank();
    }

    function test_post_evalGasBudget() public {
        // 4 cases * (50k + g * 2.5k) <= 30M  =>  g <= 2980.
        (bytes[] memory ins, bytes[] memory exp) = _andCases();
        uint64 dl = uint64(block.timestamp + 1 days);
        assertEq(mb.revealEvalGas(4, 2980), 4 * (50_000 + 2980 * 2_500));
        vm.startPrank(poster);
        mb.post(2, 1, 2980, ins, exp, 1, dl, "");
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.TooCostly.selector, mb.revealEvalGas(4, 2981), 30_000_000));
        mb.post(2, 1, 2981, ins, exp, 1, dl, "");
        vm.stopPrank();
        // The constants cover the measured eval gas (TAPEOUT.md): ~274k at 100 gates, ~2.33M at 1,000 gates.
        assertGe(mb.revealEvalGas(1, 100), 274_000);
        assertGe(mb.revealEvalGas(1, 1000), 2_330_000);
    }

    function test_check_dryRun() public {
        uint256 id = _postAnd(1e6);
        (bool ok, uint256 ff) = mb.check(id, andId);
        assertTrue(ok);
        assertEq(ff, type(uint256).max);
        (ok, ff) = mb.check(id, orId); // OR fails on 01
        assertFalse(ok);
        assertEq(ff, 1);
        (ok, ff) = mb.check(id, wideId);
        assertFalse(ok);
        assertEq(ff, 0);
        (ok, ff) = mb.check(id, latchId);
        assertFalse(ok);
        assertEq(ff, 0);
        (ok, ff) = mb.check(id, 9999);
        assertFalse(ok);
        assertEq(ff, 0);
        uint256 rev = circuits.add(solver, 2, 1, 0, MockCircuits.Fn.Revert);
        (ok, ff) = mb.check(id, rev);
        assertFalse(ok);
        assertEq(ff, 0);
        uint256 big = circuits.add(solver, 2, 1, 0, MockCircuits.Fn.And);
        circuits.setGates(big, MAX_GATES + 1);
        (ok, ff) = mb.check(id, big);
        assertFalse(ok);
        assertEq(ff, 0);
    }

    // ------------------------------------------------------------------ commit, reveal, finalize

    function test_commitRevealFinalize_happyPath() public {
        uint256 id = _postAnd(50e6);
        _commit(id, andId, solver);
        vm.roll(block.number + 1);
        vm.expectEmit(true, true, true, true);
        emit Revealed(id, solver, andId, uint64(block.number - 1), uint64(block.timestamp + 1 hours), address(0));
        vm.prank(solver);
        uint256 g = gasleft();
        mb.reveal(id, andId, SALT);
        emit log_named_uint("gas reveal (4 cases, mock eval)", g - gasleft());
        assertEq(usdt.balanceOf(solver), 0);
        assertEq(uint8(mb.status(id)), uint8(ModelBounty.Status.Provisional));
        (,,,,,, bool solved, address winner, uint256 wc,,) = mb.bounty(id);
        assertFalse(solved);
        assertEq(winner, solver);
        assertEq(wc, andId);

        // Not payable during the challenge window.
        (, uint64 ends) = mb.challenge(id);
        vm.warp(ends);
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.ChallengeOpen.selector, ends));
        mb.finalize(id);
        vm.warp(ends + 1);
        mb.finalize(id); // anyone can finalize; the reward is credited, then pulled
        assertEq(usdt.balanceOf(solver), 0);
        assertEq(mb.claimable(solver), 50e6);
        assertEq(uint8(mb.status(id)), uint8(ModelBounty.Status.Paid));
        vm.expectRevert(ModelBounty.NothingToClaim.selector);
        mb.claim(address(this));
        vm.prank(solver);
        vm.expectRevert(ModelBounty.ZeroAddress.selector);
        mb.claim(address(0));
        vm.prank(solver);
        assertEq(mb.claim(solver), 50e6);
        assertEq(usdt.balanceOf(solver), 50e6);
        assertEq(mb.claimable(solver), 0);
        vm.prank(solver);
        vm.expectRevert(ModelBounty.NothingToClaim.selector);
        mb.claim(solver);
        (,,,,,, solved,,,,) = mb.bounty(id);
        assertTrue(solved);

        vm.expectRevert(ModelBounty.Closed.selector);
        mb.finalize(id);
        vm.expectRevert(ModelBounty.Closed.selector);
        _reveal(id, andId, solver, SALT);
        vm.expectRevert(ModelBounty.Closed.selector);
        vm.prank(solver);
        mb.commit(id, bytes32(0), 0);
    }

    function test_finalize_noWinner() public {
        uint256 id = _postAnd(1e6);
        vm.expectRevert(ModelBounty.NoWinner.selector);
        mb.finalize(id);
    }

    function test_reveal_sameBlockRejected() public {
        uint256 id = _postAnd(1e6);
        _commit(id, andId, solver);
        vm.expectRevert(ModelBounty.CommitTooFresh.selector);
        _reveal(id, andId, solver, SALT);
    }

    function test_commit_onceAndRefBoundMustExist() public {
        uint256 id = _postAnd(1e6);
        _commit(id, andId, solver);
        bytes32 c = mb.commitmentOf(id, keccak256(circuits.netlist(andId)), solver, SALT);
        vm.expectRevert(ModelBounty.AlreadyCommitted.selector);
        vm.prank(solver);
        mb.commit(id, c, 0);
        vm.expectRevert(bytes("no circuit"));
        vm.prank(solver);
        mb.commit(id, bytes32(uint256(1)), 999);
    }

    function test_reveal_noCommit_badSalt_wrongCircuit() public {
        uint256 id = _postAnd(1e6);
        vm.expectRevert(ModelBounty.NoCommit.selector);
        _reveal(id, andId, solver, SALT);
        _commit(id, andId, solver);
        vm.roll(block.number + 1);
        vm.expectRevert(ModelBounty.NoCommit.selector);
        _reveal(id, andId, solver, bytes32(uint256(1)));
        vm.expectRevert(ModelBounty.NoCommit.selector);
        _reveal(id, orId, solver, SALT); // a different netlist
    }

    function test_copiedCommitment_isUseless() public {
        uint256 id = _postAnd(1e6);
        bytes32 c = mb.commitmentOf(id, keccak256(circuits.netlist(andId)), solver, SALT);
        // The thief front-runs the solver's commit with the same hash: it is stored under the thief only.
        vm.prank(thief);
        mb.commit(id, c, 0);
        vm.prank(solver);
        mb.commit(id, c, 0);
        vm.roll(block.number + 1);
        vm.expectRevert(ModelBounty.NoCommit.selector);
        _reveal(id, andId, thief, SALT);
        // A fresh commit by the thief on the solver's circuit fails the ownership check.
        _commitNetlist(id, circuits.netlist(andId), thief, THIEF_SALT, 0);
        vm.roll(block.number + 1);
        vm.expectRevert(ModelBounty.NotCircuitOwner.selector);
        _reveal(id, andId, thief, THIEF_SALT);
        _reveal(id, andId, solver, SALT);
        _finalizeAfterWindow(id);
        assertEq(usdt.balanceOf(solver), 1e6);
    }

    /// The exact theft the old circuit-id commit allowed: the solver tapes out, the thief sees the public
    /// netlist, tapes out a REF-only wrapper of it and races the reveal. The solver committed first, so the
    /// solver's reveal replaces the thief within the challenge window and the solver is paid.
    function test_refWrapperTheft_earlierCommitWins() public {
        uint256 id = _postAnd(10e6);
        // 1. The solver commits to the netlist BEFORE taping out.
        bytes memory nl = abi.encodePacked(bytes1(0x00), uint24(2), uint24(3), bytes1(0x00), uint24(4), uint24(4));
        _commitNetlist(id, nl, solver, SALT, 0);
        uint64 solverBlock = uint64(block.number);
        vm.roll(block.number + 1);
        // 2. The solver tapes out S.
        uint256 s = circuits.add(solver, 2, 1, 0, MockCircuits.Fn.And);
        circuits.setNetlist(s, nl);
        // 3. The thief tapes out W = REF(S) and commits to it (S exists now, so refBound = S is accepted).
        vm.roll(block.number + 1);
        uint256 w = circuits.add(thief, 2, 1, 0, MockCircuits.Fn.And);
        circuits.setNetlist(w, _ref2(address(circuits), s));
        _commitNetlist(id, _ref2(address(circuits), s), thief, THIEF_SALT, uint64(s));
        vm.roll(block.number + 1);
        // 4. The thief reveals first and becomes the provisional winner.
        _reveal(id, w, thief, THIEF_SALT);
        (,,,,,,, address winner,,,) = mb.bounty(id);
        assertEq(winner, thief);
        // 5. The solver reveals within the window: earlier commit, replaces the thief.
        vm.warp(block.timestamp + 30 minutes);
        vm.expectEmit(true, true, true, true);
        emit Revealed(id, solver, s, solverBlock, uint64(block.timestamp + 1 hours), thief);
        _reveal(id, s, solver, SALT);
        (,,,,,,, winner,,,) = mb.bounty(id);
        assertEq(winner, solver);
        // 6. The thief cannot take it back.
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.NotEarlier.selector, solverBlock + 2, solverBlock));
        _reveal(id, w, thief, THIEF_SALT);
        _finalizeAfterWindow(id);
        assertEq(usdt.balanceOf(solver), 10e6);
        assertEq(usdt.balanceOf(thief), 0);
    }

    /// A thief who commits EARLY to a wrapper of a predicted future circuit id is rejected: the refBound must
    /// exist at commit time, and every REF must be <= it.
    function test_predictedIdWrapper_rejected() public {
        uint256 id = _postAnd(10e6);
        uint256 future = circuits.nextId() + 1;
        bytes memory wrap = _ref2(address(circuits), future);
        // refBound = the future id: not taped out yet, so the commit reverts.
        bytes32 c = mb.commitmentOf(id, keccak256(wrap), thief, THIEF_SALT);
        vm.expectRevert(bytes("no circuit"));
        vm.prank(thief);
        mb.commit(id, c, uint64(future));
        // refBound = the newest existing id: the commit lands, but the reveal fails on the REF.
        _commitNetlist(id, wrap, thief, THIEF_SALT, uint64(circuits.nextId()));
        vm.roll(block.number + 1);
        // The solver commits and tapes out S at the predicted id.
        bytes memory nl = abi.encodePacked(bytes1(0x00), uint24(2), uint24(3), bytes1(0x00), uint24(4), uint24(4));
        _commitNetlist(id, nl, solver, SALT, 0);
        vm.roll(block.number + 1);
        uint256 s = circuits.add(solver, 2, 1, 0, MockCircuits.Fn.And);
        assertEq(s, future);
        circuits.setNetlist(s, nl);
        uint256 w = circuits.add(thief, 2, 1, 0, MockCircuits.Fn.And);
        circuits.setNetlist(w, wrap);
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.RefAfterCommit.selector, s, s - 1));
        _reveal(id, w, thief, THIEF_SALT);
        _reveal(id, s, solver, SALT);
        _finalizeAfterWindow(id);
        assertEq(usdt.balanceOf(solver), 10e6);
    }

    /// Review PoC (refs-revealed grief): an honest solver commits early to a netlist that REFs an existing
    /// library circuit L. L's owner commits later, reveals L itself and becomes provisional. The earlier commit
    /// must still win; the old "REF to a circuit already revealed for this bounty" check blocked it.
    function test_refToExistingLibraryCircuit_earlierCommitWins() public {
        address lib = makeAddr("libowner");
        uint256 l = circuits.add(lib, 2, 1, 0, MockCircuits.Fn.And);
        uint256 id = _postAnd(10e6);
        bytes memory nl = _ref2(address(circuits), l);
        _commitNetlist(id, nl, solver, SALT, uint64(l)); // honest, earlier
        vm.roll(block.number + 10);
        _commitNetlist(id, circuits.netlist(l), lib, THIEF_SALT, 0); // later
        vm.roll(block.number + 1);
        _reveal(id, l, lib, THIEF_SALT);
        uint256 x = circuits.add(solver, 2, 1, 0, MockCircuits.Fn.And);
        circuits.setNetlist(x, nl);
        _reveal(id, x, solver, SALT); // replaces the library owner
        (,,,,,,, address winner, uint256 wc,,) = mb.bounty(id);
        assertEq(winner, solver);
        assertEq(wc, x);
        _finalizeAfterWindow(id);
        assertEq(usdt.balanceOf(solver), 10e6);
        assertEq(usdt.balanceOf(lib), 0);
    }

    /// Review PoC (poster reserve): the poster commits a cheap valid answer right after posting, waits for an
    /// honest reveal and overrides it with the earlier commit. The poster can no longer commit or reveal.
    function test_posterCannotCommitOrWin() public {
        uint256 mine = circuits.add(poster, 2, 1, 0, MockCircuits.Fn.And);
        uint256 id = _postAnd(100e6);
        bytes32 pc = mb.commitmentOf(id, keccak256(circuits.netlist(mine)), poster, SALT);
        vm.prank(poster);
        vm.expectRevert(ModelBounty.PosterCannotSolve.selector);
        mb.commit(id, pc, 0);
        vm.roll(block.number + 50);
        _commit(id, andId, solver);
        vm.roll(block.number + 1);
        _reveal(id, andId, solver, SALT);
        vm.warp(block.timestamp + 59 minutes);
        vm.prank(poster);
        vm.expectRevert(ModelBounty.PosterCannotSolve.selector);
        mb.reveal(id, mine, SALT);
        _finalizeAfterWindow(id);
        assertEq(usdt.balanceOf(solver), 100e6);
        assertEq(usdt.balanceOf(poster), 900e6);
    }

    /// Review PoC (blocklisted winner): a winner the token refuses to pay used to make finalize revert forever,
    /// with no refund possible. Now finalize credits the reward and the winner claims to another recipient.
    function test_blocklistedWinner_claimsToRecipient() public {
        BlocklistUSDT bl = new BlocklistUSDT();
        ModelBounty mb2 = new ModelBounty(address(circuits), address(bl));
        bl.mint(poster, 10e6);
        vm.prank(poster);
        bl.approve(address(mb2), type(uint256).max);
        (bytes[] memory ins, bytes[] memory exp) = _andCases();
        vm.prank(poster);
        uint256 id = mb2.post(2, 1, MAX_GATES, ins, exp, 10e6, uint64(block.timestamp + 7 days), "AND");
        bytes32 c = mb2.commitmentOf(id, keccak256(circuits.netlist(andId)), solver, SALT);
        vm.prank(solver);
        mb2.commit(id, c, 0);
        vm.roll(block.number + 1);
        vm.prank(solver);
        mb2.reveal(id, andId, SALT);
        bl.setBlocked(solver, true);
        (, uint64 ends) = mb2.challenge(id);
        vm.warp(ends + 1);
        mb2.finalize(id); // no transfer, so it cannot be blocked
        assertEq(mb2.claimable(solver), 10e6);
        vm.prank(solver);
        vm.expectRevert(bytes("blocked"));
        mb2.claim(solver);
        address fresh = makeAddr("fresh");
        vm.prank(solver);
        mb2.claim(fresh);
        assertEq(bl.balanceOf(fresh), 10e6);
        assertEq(mb2.claimable(solver), 0);
    }

    /// A blocklisted poster's refund is credited too and can be claimed to another address.
    function test_blocklistedPoster_refundClaimsToRecipient() public {
        BlocklistUSDT bl = new BlocklistUSDT();
        ModelBounty mb2 = new ModelBounty(address(circuits), address(bl));
        bl.mint(poster, 10e6);
        vm.prank(poster);
        bl.approve(address(mb2), type(uint256).max);
        (bytes[] memory ins, bytes[] memory exp) = _andCases();
        vm.prank(poster);
        uint256 id = mb2.post(2, 1, MAX_GATES, ins, exp, 10e6, uint64(block.timestamp + 1 days), "AND");
        bl.setBlocked(poster, true);
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(poster);
        mb2.refund(id);
        assertEq(mb2.claimable(poster), 10e6);
        address fresh = makeAddr("fresh");
        vm.prank(poster);
        mb2.claim(fresh);
        assertEq(bl.balanceOf(fresh), 10e6);
    }

    function test_earlierCommit_overridesProvisional() public {
        uint256 id = _postAnd(10e6);
        address early = makeAddr("early");
        uint256 earlyAnd = circuits.add(early, 2, 1, 0, MockCircuits.Fn.And);
        _commitNetlist(id, circuits.netlist(earlyAnd), early, SALT, 0);
        vm.roll(block.number + 5);
        _commit(id, andId, solver);
        vm.roll(block.number + 1);
        _reveal(id, andId, solver, SALT);
        // Just before the window closes, the earlier committer reveals and takes over; the window restarts.
        (, uint64 ends) = mb.challenge(id);
        vm.warp(ends);
        _reveal(id, earlyAnd, early, SALT);
        (, uint64 ends2) = mb.challenge(id);
        assertEq(ends2, uint64(block.timestamp) + 1 hours);
        // The original solver cannot come back (later commit).
        vm.expectRevert();
        _reveal(id, andId, solver, SALT);
        _finalizeAfterWindow(id);
        assertEq(usdt.balanceOf(early), 10e6);
        assertEq(usdt.balanceOf(solver), 0);
    }

    function test_equalCommitBlock_keepsIncumbent() public {
        uint256 id = _postAnd(1e6);
        _commit(id, andId, solver);
        _commitNetlist(id, circuits.netlist(thiefAnd), thief, THIEF_SALT, 0);
        vm.roll(block.number + 1);
        _reveal(id, andId, solver, SALT);
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.NotEarlier.selector, block.number - 1, block.number - 1));
        _reveal(id, thiefAnd, thief, THIEF_SALT);
    }

    function test_challengeAfterWindow_closed() public {
        uint256 id = _postAnd(1e6);
        _commitNetlist(id, circuits.netlist(thiefAnd), thief, THIEF_SALT, 0);
        vm.roll(block.number + 1);
        _commit(id, andId, solver);
        vm.roll(block.number + 1);
        _reveal(id, andId, solver, SALT);
        (, uint64 ends) = mb.challenge(id);
        vm.warp(ends + 1);
        vm.expectRevert(ModelBounty.Closed.selector);
        _reveal(id, thiefAnd, thief, THIEF_SALT);
    }

    function test_legitRefSolution_ok() public {
        // A solver may REF an existing circuit (here the AND #andId) with refBound >= its id.
        uint256 id = _postAnd(2e6);
        bytes memory nl = _ref2(address(circuits), andId);
        _commitNetlist(id, nl, thief, THIEF_SALT, uint64(andId));
        vm.roll(block.number + 1);
        uint256 w = circuits.add(thief, 2, 1, 0, MockCircuits.Fn.And);
        circuits.setNetlist(w, nl);
        _reveal(id, w, thief, THIEF_SALT);
        _finalizeAfterWindow(id);
        assertEq(usdt.balanceOf(thief), 2e6);
    }

    function test_foreignRef_and_badNetlist() public {
        uint256 id = _postAnd(1e6);
        bytes memory foreign = _ref2(address(0xBEEF), andId);
        _commitNetlist(id, foreign, thief, THIEF_SALT, uint64(andId));
        bytes memory trunc = abi.encodePacked(bytes1(0x02), address(circuits), uint64(andId));
        _commitNetlist(id, trunc, thief, SALT, uint64(andId));
        vm.roll(block.number + 1);
        uint256 w = circuits.add(thief, 2, 1, 0, MockCircuits.Fn.And);
        circuits.setNetlist(w, foreign);
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.ForeignRef.selector, address(0xBEEF)));
        _reveal(id, w, thief, THIEF_SALT);
        circuits.setNetlist(w, trunc);
        vm.expectRevert(ModelBounty.BadNetlist.selector);
        _reveal(id, w, thief, SALT);
    }

    function test_reveal_wrongShape_tooManyGates() public {
        uint256 id = _postAnd(1e6);
        _commit(id, wideId, solver);
        vm.roll(block.number + 1);
        vm.expectRevert(ModelBounty.ShapeMismatch.selector);
        _reveal(id, wideId, solver, SALT);

        _commit(id, latchId, solver);
        vm.roll(block.number + 1);
        vm.expectRevert(ModelBounty.ShapeMismatch.selector);
        _reveal(id, latchId, solver, SALT);

        circuits.setGates(andId, MAX_GATES + 1);
        _commit(id, andId, solver);
        vm.roll(block.number + 1);
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.TooManyGates.selector, MAX_GATES + 1, MAX_GATES));
        _reveal(id, andId, solver, SALT);
    }

    function test_reveal_wrongAnswer() public {
        uint256 id = _postAnd(1e6);
        _commit(id, orId, solver);
        vm.roll(block.number + 1);
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.WrongAnswer.selector, 1));
        _reveal(id, orId, solver, SALT);
        assertEq(usdt.balanceOf(address(mb)), 1e6);
    }

    // ------------------------------------------------------------------ deadline and refund

    function test_deadline_and_refund() public {
        uint256 id = _postAnd(10e6);
        (,,,,, uint64 dl,,,,,) = mb.bounty(id);
        _commit(id, andId, solver);
        vm.expectRevert(ModelBounty.NotClosed.selector);
        vm.prank(poster);
        mb.refund(id);

        vm.warp(dl + 1);
        vm.roll(block.number + 1);
        assertEq(uint8(mb.status(id)), uint8(ModelBounty.Status.Expired));
        vm.expectRevert(ModelBounty.Closed.selector);
        _reveal(id, andId, solver, SALT);
        vm.expectRevert(ModelBounty.Closed.selector);
        vm.prank(solver);
        mb.commit(id, bytes32(0), 0);

        vm.expectRevert(ModelBounty.NotPoster.selector);
        vm.prank(solver);
        mb.refund(id);
        vm.prank(poster);
        mb.refund(id);
        assertEq(usdt.balanceOf(poster), 990e6);
        assertEq(mb.claimable(poster), 10e6);
        vm.prank(poster);
        mb.claim(poster);
        assertEq(usdt.balanceOf(poster), 1_000e6);
        assertTrue(mb.isRefunded(id));
        assertEq(uint8(mb.status(id)), uint8(ModelBounty.Status.Refunded));
        vm.expectRevert(ModelBounty.Closed.selector);
        vm.prank(poster);
        mb.refund(id);
    }

    function test_revealAtDeadline_challengeAfterDeadline_noRefund() public {
        uint256 id = _postAnd(10e6);
        (,,,,, uint64 dl,,,,,) = mb.bounty(id);
        address early = makeAddr("early");
        uint256 earlyAnd = circuits.add(early, 2, 1, 0, MockCircuits.Fn.And);
        _commitNetlist(id, circuits.netlist(earlyAnd), early, SALT, 0);
        vm.roll(block.number + 1);
        _commit(id, andId, solver);
        vm.warp(dl);
        vm.roll(block.number + 1);
        _reveal(id, andId, solver, SALT);
        // Past the deadline: no refund while a provisional winner exists, and a challenge is still accepted.
        vm.warp(dl + 10 minutes);
        vm.expectRevert(ModelBounty.Closed.selector);
        vm.prank(poster);
        mb.refund(id);
        _reveal(id, earlyAnd, early, SALT);
        _finalizeAfterWindow(id);
        assertEq(usdt.balanceOf(early), 10e6);
    }

    // ------------------------------------------------------------------ misc

    function test_multiByteOutputs() public {
        // 10-in / 10-out identity, 3 cases, bits above nOut masked in comparison.
        uint256 idc = circuits.add(solver, 10, 10, 0, MockCircuits.Fn.Identity);
        bytes[] memory ins = new bytes[](3);
        bytes[] memory exp = new bytes[](3);
        ins[0] = hex"ff03";
        exp[0] = hex"ff03";
        ins[1] = hex"0102";
        exp[1] = hex"0102";
        ins[2] = hex"0000";
        exp[2] = hex"0000";
        vm.prank(poster);
        uint256 id = mb.post(10, 10, 50, ins, exp, 3e6, uint64(block.timestamp + 1 days), "identity");
        (bool ok,) = mb.check(id, idc);
        assertTrue(ok);
        _commit(id, idc, solver);
        vm.roll(block.number + 1);
        _reveal(id, idc, solver, SALT);
        _finalizeAfterWindow(id);
        assertEq(usdt.balanceOf(solver), 3e6);
    }

    function test_unknownBounty() public {
        vm.expectRevert(ModelBounty.UnknownBounty.selector);
        mb.bounty(0);
        vm.expectRevert(ModelBounty.UnknownBounty.selector);
        mb.commit(0, bytes32(0), 0);
    }

    function test_gas_reveal_256cases() public {
        uint256 id8 = circuits.add(solver, 8, 1, 0, MockCircuits.Fn.Xor);
        bytes[] memory ins = new bytes[](256);
        bytes[] memory exp = new bytes[](256);
        for (uint256 x; x < 256; ++x) {
            ins[x] = abi.encodePacked(bytes1(uint8(x)));
            uint256 p;
            for (uint256 b; b < 8; ++b) {
                p ^= (x >> b) & 1;
            }
            exp[x] = abi.encodePacked(bytes1(uint8(p)));
        }
        vm.startPrank(poster);
        // 256 cases leave room for at most 26 gates in 30M gas.
        vm.expectRevert(abi.encodeWithSelector(ModelBounty.TooCostly.selector, mb.revealEvalGas(256, 27), 30_000_000));
        mb.post(8, 1, 27, ins, exp, 1e6, uint64(block.timestamp + 1 days), "8-bit parity");
        uint256 id = mb.post(8, 1, 26, ins, exp, 1e6, uint64(block.timestamp + 1 days), "8-bit parity");
        vm.stopPrank();
        _commit(id, id8, solver);
        vm.roll(block.number + 1);
        vm.prank(solver);
        uint256 g = gasleft();
        mb.reveal(id, id8, SALT);
        emit log_named_uint("gas reveal (256 cases, mock eval)", g - gasleft());
    }
}
