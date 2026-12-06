// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {GuardedWallet} from "../../src/guard/GuardedWallet.sol";
import {GuardFactory} from "../../src/guard/GuardFactory.sol";
import {MockCircuits} from "./mocks/MockCircuits.sol";
import {MockUSDT, ReentrantToken} from "./mocks/MockUSDT.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract GuardedWalletTest is Test {
    MockCircuits circuits;
    MockUSDT usdt;
    GuardFactory factory;
    GuardedWallet w;

    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address shop = makeAddr("shop");
    address stranger = makeAddr("stranger");
    uint256 and3;
    uint256 or3;

    event Spent(address indexed token, address indexed to, uint256 amount, bytes inputs);
    event Blocked(address indexed token, address indexed to, uint256 amount, bytes inputs, bytes verdict);
    event Created(address indexed wallet, address indexed owner, address indexed operator);

    function setUp() public {
        vm.warp(1_800_000_000); // some time on a UTC day
        circuits = new MockCircuits();
        usdt = new MockUSDT();
        factory = new GuardFactory(address(circuits));
        and3 = circuits.add(address(this), 3, 1, 0, MockCircuits.Fn.And);
        or3 = circuits.add(address(this), 3, 1, 0, MockCircuits.Fn.Or);
        vm.prank(owner);
        w = GuardedWallet(factory.create(agent, and3, address(usdt), 2e6, 5e6));
        usdt.mint(address(w), 100e6);
        vm.prank(owner);
        w.setAllowed(shop, true);
    }

    function _spend(address to, uint256 amt) internal returns (bool) {
        vm.prank(agent);
        return w.spend(address(usdt), to, amt);
    }

    function test_factory() public {
        assertEq(w.owner(), owner);
        assertEq(w.operator(), agent);
        assertEq(w.policyCircuit(), and3);
        (uint256 ptc, uint256 dc, bool set) = w.caps(address(usdt));
        assertEq(ptc, 2e6);
        assertEq(dc, 5e6);
        assertTrue(set);
        (,, set) = w.caps(address(0xBEEF));
        assertFalse(set);
        address[] memory ws = factory.walletsOf(owner);
        assertEq(ws.length, 1);
        assertEq(ws[0], address(w));
        vm.expectEmit(false, true, true, false);
        emit Created(address(0), stranger, agent);
        vm.prank(stranger);
        factory.create(agent, and3, address(usdt), 1, 1);
        assertEq(factory.walletsOf(stranger).length, 1);
    }

    function test_policyShapeChecked() public {
        uint256 and2 = circuits.add(address(this), 2, 1, 0, MockCircuits.Fn.And);
        uint256 latch = circuits.add(address(this), 3, 1, 1, MockCircuits.Fn.And);
        vm.expectRevert(GuardedWallet.BadPolicy.selector);
        factory.create(agent, and2, address(usdt), 1, 1);
        vm.expectRevert(GuardedWallet.BadPolicy.selector);
        factory.create(agent, latch, address(usdt), 1, 1);
        vm.expectRevert(bytes("no circuit"));
        factory.create(agent, 999, address(usdt), 1, 1);
        vm.expectRevert(GuardedWallet.BadPolicy.selector);
        vm.prank(owner);
        w.setPolicy(and2);
    }

    function test_spend_approved() public {
        vm.expectEmit(true, true, false, true);
        emit Spent(address(usdt), shop, 2e6, hex"07");
        assertTrue(_spend(shop, 2e6));
        assertEq(usdt.balanceOf(shop), 2e6);
        assertEq(w.spent24h(address(usdt)), 2e6);
    }

    function test_spend_blocked_notAllowlisted() public {
        vm.expectEmit(true, true, false, true);
        emit Blocked(address(usdt), stranger, 1e6, hex"06", hex"00");
        assertFalse(_spend(stranger, 1e6));
        assertEq(usdt.balanceOf(stranger), 0);
        assertEq(w.spent24h(address(usdt)), 0);
    }

    function test_spend_blocked_overPerTx() public {
        vm.expectEmit(true, true, false, true);
        emit Blocked(address(usdt), shop, 3e6, hex"05", hex"00");
        assertFalse(_spend(shop, 3e6));
    }

    function test_dailyCap_rolling24h() public {
        assertTrue(_spend(shop, 2e6));
        assertTrue(_spend(shop, 2e6));
        vm.expectEmit(true, true, false, true);
        emit Blocked(address(usdt), shop, 2e6, hex"03", hex"00");
        assertFalse(_spend(shop, 2e6)); // 4 + 2 > 5
        assertTrue(_spend(shop, 1e6)); // exactly 5
        assertEq(w.spent24h(address(usdt)), 5e6);
        assertFalse(_spend(shop, 1));
        uint256 hourStart = (block.timestamp / 1 hours) * 1 hours;
        assertEq(w.windowResetsAt(address(usdt)), hourStart + 25 hours);

        // Crossing 00:00 UTC no longer resets anything.
        uint256 nextDay = (block.timestamp / 1 days + 1) * 1 days;
        if (nextDay < hourStart + 25 hours) {
            vm.warp(nextDay);
            assertEq(w.spent24h(address(usdt)), 5e6);
            assertFalse(_spend(shop, 1));
        }
        // One second before the bucket leaves the window: still counted.
        vm.warp(hourStart + 25 hours - 1);
        assertFalse(_spend(shop, 1));
        // 25 hours after the bucket's hour began (at least 24 hours after any spend in it), it drops out.
        vm.warp(hourStart + 25 hours);
        assertEq(w.spent24h(address(usdt)), 0);
        assertEq(w.windowResetsAt(address(usdt)), 0);
        assertTrue(_spend(shop, 2e6));
        assertEq(w.spent24h(address(usdt)), 2e6);
    }

    function test_dailyCap_midnightDoubleSpendBlocked() public {
        // Spend the cap at 23:30 UTC, then try again at 00:30 UTC: the old fixed reset allowed 2x the cap.
        uint256 nextDay = (block.timestamp / 1 days + 1) * 1 days;
        vm.warp(nextDay - 30 minutes);
        assertTrue(_spend(shop, 2e6));
        assertTrue(_spend(shop, 2e6));
        assertTrue(_spend(shop, 1e6));
        vm.warp(nextDay + 30 minutes);
        assertFalse(_spend(shop, 1e6));
        assertEq(w.spent24h(address(usdt)), 5e6);
    }

    function test_dailyCap_bucketsSlide() public {
        // 1 USDT every 6 hours: spends at t0, t0+6h, ..., t0+24h. At t0+24h the t0 spend is exactly 24 hours
        // old, so it still counts and the cap is full.
        for (uint256 i; i < 5; ++i) {
            assertTrue(_spend(shop, 1e6));
            if (i < 4) vm.warp(block.timestamp + 6 hours);
        }
        assertEq(w.spent24h(address(usdt)), 5e6);
        assertFalse(_spend(shop, 1));
        // One hour later t0's bucket has left the window.
        vm.warp(block.timestamp + 1 hours);
        assertEq(w.spent24h(address(usdt)), 4e6);
        assertTrue(_spend(shop, 1e6));
        assertFalse(_spend(shop, 1));
    }

    /// Review PoC: with 24 buckets the cap could be spent twice within 23h00m01s (at hh:59:59, then 23 hours
    /// and 1 second later, when the first bucket had already dropped out). With 25 buckets it is blocked.
    function test_dailyCap_notTwiceWithin24h() public {
        GuardedWallet w2 = new GuardedWallet(address(circuits), address(this), agent, and3, address(usdt), 5e6, 5e6);
        w2.setAllowed(shop, true);
        usdt.mint(address(w2), 100e6);
        vm.warp((block.timestamp / 1 hours) * 1 hours + 3599);
        uint256 t0 = block.timestamp;
        vm.prank(agent);
        assertTrue(w2.spend(address(usdt), shop, 5e6));
        vm.warp(t0 + 23 hours + 1);
        vm.prank(agent);
        assertFalse(w2.spend(address(usdt), shop, 5e6));
        // Exactly 24 hours later: still blocked (the guarantee covers both ends of a 24-hour span).
        vm.warp(t0 + 24 hours);
        vm.prank(agent);
        assertFalse(w2.spend(address(usdt), shop, 1));
        // 24 hours and 1 second later the first spend's bucket has dropped out.
        vm.warp(t0 + 24 hours + 1);
        vm.prank(agent);
        assertTrue(w2.spend(address(usdt), shop, 5e6));
        assertEq(usdt.balanceOf(shop), 10e6);
    }

    /// Any 24-hour span [t - 24h, t] holds at most the daily cap of approved spends, at any spacing.
    function testFuzz_anyRolling24hBounded(uint32[12] memory gaps, uint256[12] memory amts) public {
        uint256[12] memory at;
        uint256[12] memory amt;
        uint256 n;
        for (uint256 i; i < 12; ++i) {
            vm.warp(block.timestamp + bound(gaps[i], 0, 30 hours));
            uint256 a = bound(amts[i], 1, 2e6);
            if (_spend(shop, a)) {
                at[n] = block.timestamp;
                amt[n] = a;
                ++n;
            }
        }
        for (uint256 i; i < n; ++i) {
            uint256 sum;
            for (uint256 j; j <= i; ++j) {
                if (at[i] - at[j] <= 24 hours) sum += amt[j];
            }
            assertLe(sum, 5e6);
        }
    }

    function test_tokenWithoutCapsBlocked() public {
        MockUSDT other = new MockUSDT();
        other.mint(address(w), 100e6);
        // Even a permissive policy cannot move a token the owner has not capped.
        circuits.setFn(and3, MockCircuits.Fn.Const1);
        vm.prank(agent);
        assertFalse(w.spend(address(other), shop, 1));
        assertEq(w.previewInputs(address(other), shop, 1), 1);
        vm.prank(owner);
        w.setCaps(address(other), 1e6, 1e6);
        vm.prank(agent);
        assertTrue(w.spend(address(other), shop, 1));
        vm.prank(owner);
        w.clearCaps(address(other));
        vm.prank(agent);
        assertFalse(w.spend(address(other), shop, 1));
    }

    function test_dailyCap_perToken() public {
        MockUSDT other = new MockUSDT();
        other.mint(address(w), 100e6);
        vm.prank(owner);
        w.setCaps(address(other), 2e6, 3e6);
        assertTrue(_spend(shop, 2e6));
        assertTrue(_spend(shop, 2e6));
        vm.startPrank(agent);
        assertTrue(w.spend(address(other), shop, 2e6));
        assertFalse(w.spend(address(other), shop, 2e6)); // other's own daily cap is 3
        vm.stopPrank();
        assertEq(w.spent24h(address(other)), 2e6);
        assertEq(w.spent24h(address(usdt)), 4e6);
    }

    function test_previewInputs() public view {
        assertEq(w.previewInputs(address(usdt), shop, 1e6), 7);
        assertEq(w.previewInputs(address(usdt), stranger, 1e6), 6);
        assertEq(w.previewInputs(address(usdt), shop, 6e6), 1);
    }

    function test_policyIsAuthoritative_orPolicy() public {
        // A permissive OR policy lets an allowlisted recipient through above the caps: the circuit decides.
        vm.prank(owner);
        w.setPolicy(or3);
        assertTrue(_spend(shop, 10e6));
        assertEq(w.spent24h(address(usdt)), 10e6);
        assertTrue(_spend(stranger, 1)); // under per-tx cap
    }

    function test_failClosed_revertingPolicy() public {
        circuits.setFn(and3, MockCircuits.Fn.Revert);
        vm.expectEmit(true, true, false, true);
        emit Blocked(address(usdt), shop, 1e6, hex"07", hex"");
        assertFalse(_spend(shop, 1e6));
    }

    function test_failClosed_returnBomb() public {
        circuits.setFn(and3, MockCircuits.Fn.ReturnBomb);
        assertFalse(_spend(shop, 1e6));
    }

    function test_failClosed_burnGas() public {
        circuits.setFn(and3, MockCircuits.Fn.BurnGas);
        assertFalse(_spend(shop, 1e6));
        assertEq(usdt.balanceOf(shop), 0);
    }

    function test_failClosed_constant0_and_zeroRecipient() public {
        vm.prank(owner);
        w.setAllowed(address(0), true);
        circuits.setFn(and3, MockCircuits.Fn.Const1);
        assertFalse(_spend(address(0), 1));
        circuits.setFn(and3, MockCircuits.Fn.Const0);
        assertFalse(_spend(shop, 1));
    }

    function test_accessControl() public {
        vm.expectRevert(GuardedWallet.NotOperator.selector);
        vm.prank(owner);
        w.spend(address(usdt), shop, 1);
        vm.startPrank(agent);
        vm.expectRevert(GuardedWallet.NotOwner.selector);
        w.setAllowed(agent, true);
        vm.expectRevert(GuardedWallet.NotOwner.selector);
        w.setCaps(address(usdt), 1e18, 1e18);
        vm.expectRevert(GuardedWallet.NotOwner.selector);
        w.setPolicy(or3);
        vm.expectRevert(GuardedWallet.NotOwner.selector);
        w.setOperator(agent);
        vm.expectRevert(GuardedWallet.NotOwner.selector);
        w.withdraw(address(usdt), 1);
        vm.stopPrank();
    }

    function test_ownerControls() public {
        vm.startPrank(owner);
        w.setCaps(address(usdt), 10e6, 20e6);
        w.setOperator(stranger);
        w.withdraw(address(usdt), 30e6);
        vm.expectRevert(GuardedWallet.ZeroAddress.selector);
        w.setCaps(address(0), 1, 1);
        vm.expectRevert(GuardedWallet.CapTooHigh.selector);
        w.setCaps(address(usdt), uint256(type(uint128).max) + 1, 1);
        vm.stopPrank();
        (uint256 ptc, uint256 dc,) = w.caps(address(usdt));
        assertEq(ptc, 10e6);
        assertEq(dc, 20e6);
        assertEq(usdt.balanceOf(owner), 30e6);
        vm.expectRevert(GuardedWallet.NotOperator.selector);
        vm.prank(agent);
        w.spend(address(usdt), shop, 1);
        vm.prank(stranger);
        assertTrue(w.spend(address(usdt), shop, 10e6));
    }

    function test_spend_reentrancyBlocked() public {
        ReentrantToken re = new ReentrantToken();
        re.mint(address(w), 10e6);
        vm.prank(owner);
        w.setCaps(address(re), 2e6, 5e6);
        // The token tries to re-enter spend() mid-transfer; the guard rejects the inner call.
        // The operator is the token itself, so the inner call passes the access check and hits the lock.
        vm.prank(owner);
        w.setOperator(address(re));
        re.arm(address(w), abi.encodeCall(GuardedWallet.spend, (address(re), shop, 1e6)));
        vm.prank(address(re));
        assertTrue(w.spend(address(re), shop, 1e6));
        assertTrue(re.reentered());
        assertFalse(re.reentrySucceeded());
        assertEq(re.balanceOf(shop), 1e6);
        assertEq(w.spent24h(address(re)), 1e6);
    }

    function testFuzz_neverExceedsCapsWithAndPolicy(uint256[8] memory amts) public {
        uint256 total;
        for (uint256 i; i < 8; ++i) {
            uint256 a = bound(amts[i], 0, 4e6);
            uint256 before = w.spent24h(address(usdt));
            bool ok = _spend(shop, a);
            bool expectOk = a <= 2e6 && before + a <= 5e6;
            assertEq(ok, expectOk);
            if (ok) total += a;
        }
        assertLe(total, 5e6);
        assertEq(usdt.balanceOf(shop), total);
        assertEq(w.spent24h(address(usdt)), total);
    }

    function test_gas_spend() public {
        _spend(shop, 1e6);
        vm.prank(agent);
        uint256 g = gasleft();
        w.spend(address(usdt), shop, 1e6);
        emit log_named_uint("gas spend (approved, mock eval)", g - gasleft());
    }
}
