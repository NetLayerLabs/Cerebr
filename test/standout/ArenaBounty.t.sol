// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ArenaBounty} from "../../src/arena/ArenaBounty.sol";
import {INeuralArena} from "../../src/arena/INeuralArena.sol";
import {MockUSDT, ReentrantToken, BlocklistUSDT} from "../accelerate/mocks/MockUSDT.sol";
import {MockArena} from "./StandoutMocks.sol";

contract ArenaBountyTest is Test {
    MockArena arena;
    MockUSDT usdt;
    ArenaBounty b;
    address team = makeAddr("team");
    address friend = makeAddr("friend");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address keeper = makeAddr("keeper");
    uint64 expiry;
    uint256 oldGame;

    event Funded(address indexed funder, uint256 amount);
    event Claimed(address indexed winner, uint256 indexed gameId, uint256 amount);
    event Withdrawn(address indexed funder, uint256 amount);

    function setUp() public {
        arena = new MockArena();
        usdt = new MockUSDT();
        // Games that exist before the bounty: one of them is even a human win.
        arena.start(bob);
        oldGame = arena.start(alice);
        arena.setStatus(oldGame, INeuralArena.Status.HumanWon);
        expiry = uint64(block.timestamp + 30 days);
        b = new ArenaBounty(address(arena), address(usdt), 0, expiry);
        _give(team, 1000e6);
        _give(friend, 100e6);
    }

    function _give(address who, uint256 amount) internal {
        usdt.mint(who, amount);
        vm.prank(who);
        usdt.approve(address(b), type(uint256).max);
    }

    function _fund(address who, uint256 amount) internal {
        vm.prank(who);
        b.fund(amount);
    }

    function _humanWin(address player) internal returns (uint256 id) {
        id = arena.start(player);
        arena.setStatus(id, INeuralArena.Status.HumanWon);
    }

    // ------------------------------------------------------------------ constructor

    function test_constructor_defaultsToNextGame() public view {
        assertEq(b.firstEligibleGameId(), 3);
        assertEq(b.expiresAt(), expiry);
        assertEq(address(b.arena()), address(arena));
        assertFalse(b.closed());
        assertEq(b.pot(), 0);
        (address w, uint256 g) = b.winner();
        assertEq(w, address(0));
        assertEq(g, 0);
    }

    function test_constructor_explicitFirstEligible() public {
        ArenaBounty b2 = new ArenaBounty(address(arena), address(usdt), 10, expiry);
        assertEq(b2.firstEligibleGameId(), 10);
    }

    function test_constructor_rejectsPastGames() public {
        vm.expectRevert(abi.encodeWithSelector(ArenaBounty.GameAlreadyStarted.selector, 2, 2));
        new ArenaBounty(address(arena), address(usdt), 2, expiry);
        vm.expectRevert(abi.encodeWithSelector(ArenaBounty.GameAlreadyStarted.selector, 1, 2));
        new ArenaBounty(address(arena), address(usdt), 1, expiry);
    }

    function test_constructor_rejectsBadArgs() public {
        vm.expectRevert(ArenaBounty.BadExpiry.selector);
        new ArenaBounty(address(arena), address(usdt), 0, uint64(block.timestamp));
        vm.expectRevert(ArenaBounty.ZeroAddress.selector);
        new ArenaBounty(address(0), address(usdt), 0, expiry);
        vm.expectRevert(ArenaBounty.ZeroAddress.selector);
        new ArenaBounty(address(arena), address(0), 0, expiry);
    }

    // ------------------------------------------------------------------ fund

    function test_fund_recordsContributions() public {
        vm.expectEmit(address(b));
        emit Funded(team, 50e6);
        _fund(team, 50e6);
        _fund(friend, 5e6);
        _fund(team, 10e6);
        assertEq(b.contributions(team), 60e6);
        assertEq(b.contributions(friend), 5e6);
        assertEq(b.totalContributed(), 65e6);
        assertEq(b.pot(), 65e6);
    }

    function test_fund_rejectsZeroAndExpired() public {
        vm.prank(team);
        vm.expectRevert(ArenaBounty.ZeroAmount.selector);
        b.fund(0);
        vm.warp(expiry);
        vm.prank(team);
        vm.expectRevert(ArenaBounty.Expired.selector);
        b.fund(1e6);
    }

    // ------------------------------------------------------------------ claim

    function test_claim_paysWholePotToPlayer() public {
        _fund(team, 50e6);
        _fund(friend, 5e6);
        usdt.mint(address(b), 1e6); // a direct donation is part of the prize
        uint256 g = _humanWin(alice);
        assertTrue(b.canClaim(g));

        vm.expectEmit(address(b));
        emit Claimed(alice, g, 56e6);
        vm.prank(keeper); // anyone can trigger it; the player is paid
        b.claim(g);

        assertEq(usdt.balanceOf(alice), 56e6);
        assertEq(usdt.balanceOf(keeper), 0);
        assertEq(usdt.balanceOf(address(b)), 0);
        assertTrue(b.closed());
        assertEq(b.pot(), 0);
        assertEq(b.paid(), 56e6);
        (address w, uint256 wg) = b.winner();
        assertEq(w, alice);
        assertEq(wg, g);
        assertFalse(b.canClaim(g));
    }

    function test_claim_oldGameIneligible() public {
        _fund(team, 50e6);
        assertFalse(b.canClaim(oldGame));
        vm.expectRevert(abi.encodeWithSelector(ArenaBounty.IneligibleGame.selector, oldGame, 3));
        b.claim(oldGame);
        vm.expectRevert(abi.encodeWithSelector(ArenaBounty.IneligibleGame.selector, 0, 3));
        b.claim(0);
    }

    function test_claim_explicitFirstEligibleSkipsEarlierNewGames() public {
        ArenaBounty b2 = new ArenaBounty(address(arena), address(usdt), 5, expiry);
        usdt.mint(address(b2), 10e6);
        uint256 g3 = _humanWin(alice);
        uint256 g4 = _humanWin(alice);
        vm.expectRevert(abi.encodeWithSelector(ArenaBounty.IneligibleGame.selector, g3, 5));
        b2.claim(g3);
        vm.expectRevert(abi.encodeWithSelector(ArenaBounty.IneligibleGame.selector, g4, 5));
        b2.claim(g4);
        uint256 g5 = _humanWin(bob);
        b2.claim(g5);
        assertEq(usdt.balanceOf(bob), 10e6);
    }

    function test_claim_requiresHumanWin() public {
        _fund(team, 50e6);
        uint256 g = arena.start(alice);
        INeuralArena.Status[4] memory bad = [
            INeuralArena.Status.Active,
            INeuralArena.Status.BotWon,
            INeuralArena.Status.Draw,
            INeuralArena.Status.None
        ];
        for (uint256 i; i < bad.length; ++i) {
            arena.setStatus(g, bad[i]);
            assertFalse(b.canClaim(g));
            vm.expectRevert(abi.encodeWithSelector(ArenaBounty.NotHumanWin.selector, g, bad[i]));
            b.claim(g);
        }
        // A game id that does not exist yet reads as Status.None.
        vm.expectRevert(abi.encodeWithSelector(ArenaBounty.NotHumanWin.selector, 99, INeuralArena.Status.None));
        b.claim(99);
    }

    function test_claim_oneWinnerOnly() public {
        _fund(team, 50e6);
        uint256 g1 = _humanWin(alice);
        uint256 g2 = _humanWin(bob);
        b.claim(g1);
        vm.expectRevert(ArenaBounty.Closed.selector);
        b.claim(g1);
        vm.expectRevert(ArenaBounty.Closed.selector);
        b.claim(g2);
        assertEq(usdt.balanceOf(bob), 0);
        // The pot cannot be refilled after the claim.
        vm.prank(team);
        vm.expectRevert(ArenaBounty.Closed.selector);
        b.fund(1e6);
    }

    function test_claim_emptyPotReverts() public {
        uint256 g = _humanWin(alice);
        assertFalse(b.canClaim(g));
        vm.expectRevert(ArenaBounty.EmptyPot.selector);
        b.claim(g);
        // The win still counts once the pot is funded.
        _fund(team, 1e6);
        b.claim(g);
        assertEq(usdt.balanceOf(alice), 1e6);
    }

    function test_claim_afterExpiryReverts() public {
        _fund(team, 50e6);
        uint256 g = _humanWin(alice);
        vm.warp(expiry);
        assertFalse(b.canClaim(g));
        vm.expectRevert(ArenaBounty.Expired.selector);
        b.claim(g);
    }

    function test_claim_blockedPlayerLeavesPotOpen() public {
        BlocklistUSDT bl = new BlocklistUSDT();
        ArenaBounty b2 = new ArenaBounty(address(arena), address(bl), 0, expiry);
        bl.mint(address(b2), 10e6);
        uint256 g1 = _humanWin(alice);
        uint256 g2 = _humanWin(bob);
        bl.setBlocked(alice, true);
        vm.expectRevert("blocked");
        b2.claim(g1);
        assertFalse(b2.closed());
        b2.claim(g2);
        assertEq(bl.balanceOf(bob), 10e6);
    }

    // ------------------------------------------------------------------ expiry withdrawals

    function test_withdraw_afterExpiryReturnsContributions() public {
        _fund(team, 50e6);
        _fund(friend, 5e6);
        vm.prank(team);
        vm.expectRevert(ArenaBounty.NotExpired.selector);
        b.withdraw();

        vm.warp(expiry);
        vm.expectEmit(address(b));
        emit Withdrawn(team, 50e6);
        vm.prank(team);
        b.withdraw();
        assertEq(usdt.balanceOf(team), 1000e6);
        assertEq(b.contributions(team), 0);
        vm.prank(team);
        vm.expectRevert(ArenaBounty.NothingToWithdraw.selector);
        b.withdraw();

        address cold = makeAddr("cold");
        vm.prank(friend);
        b.sweep(cold);
        assertEq(usdt.balanceOf(cold), 5e6);
        assertEq(b.totalContributed(), 0);

        vm.prank(alice);
        vm.expectRevert(ArenaBounty.NothingToWithdraw.selector);
        b.withdraw();
        vm.prank(team);
        vm.expectRevert(ArenaBounty.ZeroAddress.selector);
        b.sweep(address(0));
    }

    function test_withdraw_impossibleAfterClaim() public {
        _fund(team, 50e6);
        b.claim(_humanWin(alice));
        vm.warp(expiry);
        vm.prank(team);
        vm.expectRevert(ArenaBounty.Closed.selector);
        b.withdraw();
    }

    function testFuzz_claimPaysEverything(uint96 a, uint96 c, uint96 donation) public {
        a = uint96(bound(a, 1, 1e15));
        c = uint96(bound(c, 0, 1e15));
        donation = uint96(bound(donation, 0, 1e15));
        _give(alice, a);
        _give(bob, c);
        _fund(alice, a);
        if (c != 0) _fund(bob, c);
        usdt.mint(address(b), donation);
        address p = makeAddr("player");
        b.claim(_humanWin(p));
        assertEq(usdt.balanceOf(p), uint256(a) + c + donation);
        assertEq(usdt.balanceOf(address(b)), 0);
    }

    // ------------------------------------------------------------------ reentrancy

    function test_reentrancy_claimDuringFund() public {
        ReentrantToken rt = new ReentrantToken();
        ArenaBounty b2 = new ArenaBounty(address(arena), address(rt), 0, expiry);
        uint256 g = _humanWin(alice);
        rt.mint(team, 10e6);
        vm.prank(team);
        rt.approve(address(b2), type(uint256).max);
        rt.arm(address(b2), abi.encodeCall(ArenaBounty.claim, (g)));
        vm.prank(team);
        b2.fund(10e6);
        assertTrue(rt.reentered());
        assertFalse(rt.reentrySucceeded());
        assertFalse(b2.closed());
        assertEq(b2.contributions(team), 10e6);
    }

    function test_reentrancy_withdrawDuringClaim() public {
        ReentrantToken rt = new ReentrantToken();
        ArenaBounty b2 = new ArenaBounty(address(arena), address(rt), 0, expiry);
        rt.mint(team, 10e6);
        vm.prank(team);
        rt.approve(address(b2), type(uint256).max);
        vm.prank(team);
        b2.fund(10e6);
        uint256 g = _humanWin(alice);
        rt.arm(address(b2), abi.encodeCall(ArenaBounty.claim, (g)));
        b2.claim(g);
        assertTrue(rt.reentered());
        assertFalse(rt.reentrySucceeded());
        assertEq(rt.balanceOf(alice), 10e6);
    }
}
