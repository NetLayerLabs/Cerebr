// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {CerebrOracle} from "../../src/oracle/CerebrOracle.sol";
import {RoyaltySplitter} from "../../src/royalty/RoyaltySplitter.sol";
import {RoyaltySplitterFactory} from "../../src/royalty/RoyaltySplitterFactory.sol";
import {MockUSDT, ReentrantToken} from "../accelerate/mocks/MockUSDT.sol";
import {MockNftCircuits, NL} from "./StandoutMocks.sol";

contract RoyaltySplitterTest is Test {
    MockNftCircuits cpu;
    MockNftCircuits otherCpu;
    MockUSDT usdt;
    CerebrOracle oracle;
    RoyaltySplitterFactory factory;

    address treasury = makeAddr("treasury");
    address maker = makeAddr("maker"); // owns the paid model
    address up1 = makeAddr("up1");
    address up2 = makeAddr("up2");
    address up3 = makeAddr("up3");
    address caller = makeAddr("caller");

    uint256 c1;
    uint256 c2;
    uint256 c3;

    event Distributed(uint256 amount, uint256 royalties, uint256 toManager);
    event Created(address indexed splitter, uint256 indexed circuitId, address indexed manager);
    event CircuitWithdrawn(address indexed to, uint256 indexed circuitId);

    function setUp() public {
        cpu = new MockNftCircuits();
        otherCpu = new MockNftCircuits();
        usdt = new MockUSDT();
        oracle = new CerebrOracle(address(cpu), address(usdt), treasury, 1000); // 10% protocol
        factory = new RoyaltySplitterFactory(address(oracle));
        c1 = cpu.tapeout(up1, NL.nand(2, 3), 2, 1);
        c2 = cpu.tapeout(up2, NL.nand(2, 3), 2, 1);
        c3 = cpu.tapeout(up3, NL.nand(2, 3), 2, 1);
        usdt.mint(caller, 1_000e6);
        vm.startPrank(caller);
        usdt.approve(address(oracle), type(uint256).max);
        oracle.deposit(1_000e6);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ helpers

    /// @dev Tapes out a model for `maker`, creates its splitter, moves the NFT in and sets a live price.
    function _model(bytes memory nl, uint16 bps, uint256 price) internal returns (uint256 id, RoyaltySplitter s) {
        id = cpu.tapeout(maker, nl, 2, 1);
        vm.prank(maker);
        s = RoyaltySplitter(factory.create(id, bps));
        vm.prank(maker);
        cpu.safeTransferFrom(maker, address(s), id);
        if (price != 0) {
            vm.prank(maker);
            s.setPrice(price);
            vm.warp(block.timestamp + oracle.PRICE_DELAY());
        }
    }

    function _ask(uint256 id, uint256 times) internal {
        vm.startPrank(caller);
        for (uint256 i; i < times; ++i) {
            oracle.ask(id, hex"03", type(uint256).max);
        }
        vm.stopPrank();
    }

    function _three() internal view returns (bytes memory) {
        // REFs c1, c2, c3 (c2 twice), a REF to another CPU (ignored), plus NANDs and a LATCH.
        bytes memory a = bytes.concat(NL.ref(address(cpu), uint64(c1)), NL.nand(2, 4));
        a = bytes.concat(a, NL.ref(address(cpu), uint64(c2)), NL.ref(address(otherCpu), 1));
        a = bytes.concat(a, NL.ref(address(cpu), uint64(c2)), NL.latch(5));
        return bytes.concat(a, NL.ref(address(cpu), uint64(c3)), NL.nand(9, 10));
    }

    // ------------------------------------------------------------------ creation

    function test_create_parsesUpstream() public {
        vm.prank(maker);
        uint256 id = cpu.tapeout(maker, _three(), 2, 1);
        vm.expectEmit(false, true, true, false, address(factory));
        emit Created(address(0), id, maker);
        vm.prank(maker);
        RoyaltySplitter s = RoyaltySplitter(factory.create(id, 1500));
        uint256[] memory u = s.upstream();
        assertEq(u.length, 3);
        assertEq(u[0], c1);
        assertEq(u[1], c2);
        assertEq(u[2], c3);
        assertEq(s.manager(), maker);
        assertEq(s.circuitId(), id);
        assertEq(s.royaltyBps(), 1500);
        assertEq(address(s.usdt()), address(usdt));
        assertEq(factory.splitterOf(id), address(s));
        assertTrue(factory.isSplitter(address(s)));
    }

    function test_create_noRefs() public {
        (, RoyaltySplitter s) = _model(NL.nand(2, 3), 2000, 0);
        assertEq(s.upstream().length, 0);
    }

    function test_create_onlyOwner() public {
        uint256 id = cpu.tapeout(maker, NL.nand(2, 3), 2, 1);
        vm.prank(caller);
        vm.expectRevert(RoyaltySplitterFactory.NotCircuitOwner.selector);
        factory.create(id, 1000);
    }

    function test_create_bpsCap() public {
        uint256 id = cpu.tapeout(maker, NL.nand(2, 3), 2, 1);
        vm.prank(maker);
        vm.expectRevert(RoyaltySplitter.BpsTooHigh.selector);
        factory.create(id, 5001);
        vm.prank(maker);
        factory.create(id, 5000);
    }

    function test_create_badNetlist() public {
        uint256 id = cpu.tapeout(maker, hex"03", 2, 1);
        vm.prank(maker);
        vm.expectRevert(RoyaltySplitter.BadNetlist.selector);
        factory.create(id, 1000);
        uint256 id2 = cpu.tapeout(maker, hex"000000020000", 2, 1); // truncated NAND
        vm.prank(maker);
        vm.expectRevert(RoyaltySplitter.BadNetlist.selector);
        factory.create(id2, 1000);
        uint256 id3 = cpu.tapeout(maker, hex"02b04eb79d1a", 2, 1); // truncated REF
        vm.prank(maker);
        vm.expectRevert(RoyaltySplitter.BadNetlist.selector);
        factory.create(id3, 1000);
    }

    function test_create_tooManyUpstream() public {
        bytes memory nl;
        for (uint256 i; i < 33; ++i) {
            uint256 id = cpu.tapeout(up1, NL.nand(2, 3), 2, 1);
            nl = bytes.concat(nl, NL.ref(address(cpu), uint64(id)));
        }
        uint256 big = cpu.tapeout(maker, nl, 2, 1);
        vm.prank(maker);
        vm.expectRevert(RoyaltySplitter.TooManyUpstream.selector);
        factory.create(big, 1000);
    }

    // ------------------------------------------------------------------ NFT handling

    function test_nft_acceptsOnlyOwnCircuit() public {
        (uint256 id, RoyaltySplitter s) = _model(NL.nand(2, 3), 1000, 0);
        assertEq(cpu.ownerOf(id), address(s));
        // Another circuit of the same CPU.
        vm.prank(up1);
        vm.expectRevert();
        cpu.safeTransferFrom(up1, address(s), c1);
        // The same id on another collection.
        uint256 o = otherCpu.tapeout(maker, NL.nand(2, 3), 2, 1);
        while (o < id) o = otherCpu.tapeout(maker, NL.nand(2, 3), 2, 1);
        assertEq(o, id);
        vm.prank(maker);
        vm.expectRevert();
        otherCpu.safeTransferFrom(maker, address(s), id);
        // Direct call.
        vm.expectRevert(RoyaltySplitter.WrongToken.selector);
        s.onERC721Received(address(0), address(0), id, "");
    }

    function test_withdrawCircuit() public {
        (uint256 id, RoyaltySplitter s) = _model(bytes.concat(NL.ref(address(cpu), uint64(c1))), 1000, 1e6);
        _ask(id, 2); // 2 * 0.9 USDT creator share accrues to the splitter
        vm.prank(caller);
        vm.expectRevert(RoyaltySplitter.NotManager.selector);
        s.withdrawCircuit(caller);
        vm.prank(maker);
        vm.expectRevert(RoyaltySplitter.ZeroAddress.selector);
        s.withdrawCircuit(address(0));
        vm.expectEmit(address(s));
        emit CircuitWithdrawn(maker, id);
        vm.prank(maker);
        s.withdrawCircuit(maker);
        assertEq(cpu.ownerOf(id), maker);
        // Earnings from while the splitter owned it are still shared.
        assertEq(s.pending(), 1.8e6);
        s.distribute();
        assertEq(s.owed(up1), 0.18e6);
        assertEq(s.owed(maker), 1.62e6);
        // New asks pay the manager directly now.
        _ask(id, 1);
        assertEq(oracle.earnings(maker), 0.9e6);
        // And the manager can put it back.
        vm.prank(maker);
        cpu.safeTransferFrom(maker, address(s), id);
        assertEq(cpu.ownerOf(id), address(s));
    }

    /// @dev A contract manager with no onERC721Received (a multisig, a smart account) still gets the NFT back,
    ///      and can send it to any address it picks.
    function test_withdrawCircuit_contractManagerNoReceiver() public {
        NoReceiverManager m = new NoReceiverManager();
        uint256 id = cpu.tapeout(address(m), bytes.concat(NL.ref(address(cpu), uint64(c1))), 2, 1);
        RoyaltySplitter s = m.makeSplitter(factory, id, 1000);
        m.moveIn(cpu, address(s), id);
        assertEq(cpu.ownerOf(id), address(s));
        // The old safeTransferFrom to the manager reverts (the NFT would be stuck); withdrawCircuit uses transferFrom.
        vm.prank(address(s));
        vm.expectRevert();
        cpu.safeTransferFrom(address(s), address(m), id);
        m.withdraw(s, address(m));
        assertEq(cpu.ownerOf(id), address(m));
        // Or straight to another address.
        m.moveIn(cpu, address(s), id);
        m.withdraw(s, up2);
        assertEq(cpu.ownerOf(id), up2);
    }

    function test_rescueStrayCircuit() public {
        (uint256 id, RoyaltySplitter s) = _model(bytes.concat(NL.ref(address(cpu), uint64(c1))), 1000, 1e6);
        vm.prank(up1);
        cpu.transferFrom(up1, address(s), c1); // a plain transfer bypasses onERC721Received
        _ask(id, 1);
        s.distribute(); // the upstream owner is the splitter itself: its share goes to the manager
        assertEq(s.owed(address(s)), 0);
        assertEq(s.owed(maker), 0.9e6);
        vm.prank(maker);
        vm.expectRevert(RoyaltySplitter.WrongToken.selector);
        s.rescueCircuit(id);
        vm.prank(caller);
        vm.expectRevert(RoyaltySplitter.NotManager.selector);
        s.rescueCircuit(c1);
        vm.prank(maker);
        s.rescueCircuit(c1);
        assertEq(cpu.ownerOf(c1), maker);
    }

    // ------------------------------------------------------------------ price forwarding

    function test_setPrice_forwards() public {
        (uint256 id, RoyaltySplitter s) = _model(NL.nand(2, 3), 1000, 0);
        vm.prank(maker);
        s.setPrice(2e6);
        (uint256 p, uint64 at) = oracle.pendingPriceOf(id);
        assertEq(p, 2e6);
        assertEq(at, block.timestamp + oracle.PRICE_DELAY());
        vm.warp(at);
        assertEq(oracle.priceOf(id), 2e6);
        vm.prank(maker);
        s.setPrice(1e6); // a decrease applies at once
        assertEq(oracle.priceOf(id), 1e6);
        // Only the manager, and the manager can no longer price it directly.
        vm.prank(caller);
        vm.expectRevert(RoyaltySplitter.NotManager.selector);
        s.setPrice(0);
        vm.prank(maker);
        vm.expectRevert(CerebrOracle.NotCircuitOwner.selector);
        oracle.setPrice(id, 0);
    }

    // ------------------------------------------------------------------ distribution math

    function test_distribute_zeroUpstream() public {
        (uint256 id, RoyaltySplitter s) = _model(NL.nand(2, 3), 5000, 1e6);
        _ask(id, 3);
        vm.expectEmit(address(s));
        emit Distributed(2.7e6, 0, 2.7e6);
        assertEq(s.distribute(), 2.7e6);
        assertEq(s.owed(maker), 2.7e6);
        vm.prank(maker);
        s.withdraw();
        assertEq(usdt.balanceOf(maker), 2.7e6);
        assertEq(usdt.balanceOf(treasury), 0);
        assertEq(oracle.earnings(treasury), 0.3e6);
    }

    function test_distribute_oneUpstream() public {
        (uint256 id, RoyaltySplitter s) = _model(bytes.concat(NL.ref(address(cpu), uint64(c2))), 2500, 1e6);
        _ask(id, 4); // 3.6 USDT to the splitter
        s.distribute();
        assertEq(s.owed(up2), 0.9e6);
        assertEq(s.owed(maker), 2.7e6);
        assertEq(s.totalOwed(), 3.6e6);
        assertEq(s.totalRoyalties(), 0.9e6);
        vm.prank(caller);
        s.release(up2); // anyone can push a balance to its owner
        assertEq(usdt.balanceOf(up2), 0.9e6);
        vm.prank(up2);
        vm.expectRevert(RoyaltySplitter.NothingOwed.selector);
        s.withdraw();
    }

    function test_distribute_threeUpstreamWithDust() public {
        (uint256 id, RoyaltySplitter s) = _model(_three(), 1000, 1_000_001);
        _ask(id, 1);
        // creator share = 1_000_001 - 100_000 (protocol) = 900_001
        uint256 amount = 900_001;
        uint256 each = (amount * 1000) / 10_000 / 3; // 30_000
        assertEq(s.distribute(), amount);
        assertEq(s.owed(up1), each);
        assertEq(s.owed(up2), each);
        assertEq(s.owed(up3), each);
        assertEq(s.owed(maker), amount - 3 * each);
        assertEq(usdt.balanceOf(address(s)), s.totalOwed());
        // Nothing new: a second call credits nothing.
        assertEq(s.distribute(), 0);
    }

    function test_distribute_followsUpstreamOwnership() public {
        (uint256 id, RoyaltySplitter s) = _model(_three(), 3000, 1e6);
        _ask(id, 1);
        s.distribute(); // 0.9 USDT: 0.09 each
        address buyer = makeAddr("buyer");
        vm.prank(up2);
        cpu.transferFrom(up2, buyer, c2);
        _ask(id, 1);
        s.distribute();
        assertEq(s.owed(up2), 0.09e6); // earned before the sale, kept
        assertEq(s.owed(buyer), 0.09e6); // earned after the sale
        assertEq(s.owed(up1), 0.18e6);
        assertEq(s.owed(maker), 1.8e6 - 0.54e6);
    }

    function test_distribute_tree() public {
        // B REFs c3; A REFs B. A's royalties to B flow on to c3 through B's own splitter.
        (uint256 idB, RoyaltySplitter sB) = _model(bytes.concat(NL.ref(address(cpu), uint64(c3))), 5000, 0);
        address makerB = maker;
        (uint256 idA, RoyaltySplitter sA) = _model(bytes.concat(NL.ref(address(cpu), uint64(idB))), 2000, 1e6);
        _ask(idA, 10); // 9 USDT to A
        sA.distribute();
        assertEq(sA.owed(address(sB)), 1.8e6);
        sA.release(address(sB));
        assertEq(sB.pending(), 1.8e6);
        sB.distribute();
        assertEq(sB.owed(up3), 0.9e6);
        assertEq(sB.owed(makerB), 0.9e6);
        assertEq(cpu.ownerOf(idA), address(sA));
    }

    function test_distribute_includesDirectUsdt() public {
        (, RoyaltySplitter s) = _model(bytes.concat(NL.ref(address(cpu), uint64(c1))), 1000, 0);
        usdt.mint(address(s), 10e6);
        assertEq(s.pending(), 10e6);
        s.distribute();
        assertEq(s.owed(up1), 1e6);
        assertEq(s.owed(maker), 9e6);
        assertEq(s.pending(), 0);
    }

    function testFuzz_distributeConserves(uint64 amount, uint16 bps, uint8 refs) public {
        bps = uint16(bound(bps, 0, 5000));
        refs = uint8(bound(refs, 0, 6));
        bytes memory nl = NL.nand(2, 3);
        for (uint256 i; i < refs; ++i) {
            uint256 u = cpu.tapeout(makeAddr(string(abi.encode(i))), NL.nand(2, 3), 2, 1);
            nl = bytes.concat(nl, NL.ref(address(cpu), uint64(u)));
        }
        (, RoyaltySplitter s) = _model(nl, bps, 0);
        usdt.mint(address(s), amount);
        s.distribute();
        uint256 sum = s.owed(maker);
        uint256[] memory u2 = s.upstream();
        assertEq(u2.length, refs);
        for (uint256 i; i < u2.length; ++i) {
            sum += s.owed(cpu.ownerOf(u2[i]));
        }
        assertEq(sum, amount);
        assertEq(s.totalOwed(), amount);
        assertLe(s.totalRoyalties(), (uint256(amount) * bps) / 10_000);
    }

    // ------------------------------------------------------------------ reentrancy

    function test_reentrancy_releaseDuringRelease() public {
        ReentrantToken rt = new ReentrantToken();
        CerebrOracle o2 = new CerebrOracle(address(cpu), address(rt), treasury, 1000);
        RoyaltySplitterFactory f2 = new RoyaltySplitterFactory(address(o2));
        uint256 id = cpu.tapeout(maker, bytes.concat(NL.ref(address(cpu), uint64(c1))), 2, 1);
        vm.prank(maker);
        RoyaltySplitter s = RoyaltySplitter(f2.create(id, 1000));
        rt.mint(address(s), 10e6);
        s.distribute();
        rt.arm(address(s), abi.encodeCall(RoyaltySplitter.release, (up1)));
        vm.prank(maker);
        s.withdraw();
        assertTrue(rt.reentered());
        assertFalse(rt.reentrySucceeded());
        assertEq(rt.balanceOf(maker), 9e6);
        assertEq(s.owed(up1), 1e6);
        assertEq(rt.balanceOf(address(s)), s.totalOwed());
    }

    function test_reentrancy_distributeDuringRelease() public {
        ReentrantToken rt = new ReentrantToken();
        CerebrOracle o2 = new CerebrOracle(address(cpu), address(rt), treasury, 1000);
        RoyaltySplitterFactory f2 = new RoyaltySplitterFactory(address(o2));
        uint256 id = cpu.tapeout(maker, bytes.concat(NL.ref(address(cpu), uint64(c1))), 2, 1);
        vm.prank(maker);
        RoyaltySplitter s = RoyaltySplitter(f2.create(id, 1000));
        rt.mint(address(s), 10e6);
        s.distribute();
        rt.arm(address(s), abi.encodeCall(RoyaltySplitter.distribute, ()));
        s.release(up1);
        assertTrue(rt.reentered());
        assertFalse(rt.reentrySucceeded());
        assertEq(rt.balanceOf(address(s)), s.totalOwed());
    }
}

/// @dev A manager contract without onERC721Received: safeTransferFrom to it reverts.
contract NoReceiverManager {
    function makeSplitter(RoyaltySplitterFactory f, uint256 id, uint16 bps) external returns (RoyaltySplitter) {
        return RoyaltySplitter(f.create(id, bps));
    }

    function moveIn(MockNftCircuits cpu, address splitter, uint256 id) external {
        cpu.safeTransferFrom(address(this), splitter, id);
    }

    function withdraw(RoyaltySplitter s, address to) external {
        s.withdrawCircuit(to);
    }
}
