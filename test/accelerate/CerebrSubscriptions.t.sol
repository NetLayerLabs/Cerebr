// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {CerebrSubscriptions} from "../../src/subs/CerebrSubscriptions.sol";
import {MockUSDT} from "./mocks/MockUSDT.sol";

contract CerebrSubscriptionsTest is Test {
    MockUSDT usdt;
    CerebrSubscriptions subs;
    address payee = makeAddr("payee");
    address alice = makeAddr("alice");
    uint256 planId;

    event Subscribed(uint256 indexed planId, address indexed user, uint32 periods, uint64 expiry);

    function setUp() public {
        vm.warp(1_800_000_000);
        usdt = new MockUSDT();
        subs = new CerebrSubscriptions(address(usdt));
        planId = subs.createPlan(payee, 5e6, 30 days, "Cerebr signal feed");
        usdt.mint(alice, 100e6);
        vm.prank(alice);
        usdt.approve(address(subs), type(uint256).max);
    }

    function test_plan() public view {
        (address p, uint256 price, uint64 period, string memory name) = subs.plan(planId);
        assertEq(p, payee);
        assertEq(price, 5e6);
        assertEq(period, 30 days);
        assertEq(name, "Cerebr signal feed");
        assertEq(subs.planCount(), 1);
    }

    function test_createPlan_validation() public {
        vm.expectRevert(CerebrSubscriptions.ZeroAddress.selector);
        subs.createPlan(address(0), 1, 1, "");
        vm.expectRevert(CerebrSubscriptions.BadPeriod.selector);
        subs.createPlan(payee, 1, 0, "");
        vm.expectRevert(CerebrSubscriptions.UnknownPlan.selector);
        subs.plan(7);
    }

    function test_subscribe_extendsAndPays() public {
        assertFalse(subs.isActive(planId, alice));
        uint64 exp1 = uint64(block.timestamp + 60 days);
        vm.expectEmit(true, true, false, true);
        emit Subscribed(planId, alice, 2, exp1);
        vm.prank(alice);
        subs.subscribe(planId, 2);
        assertEq(subs.expiry(planId, alice), exp1);
        assertTrue(subs.isActive(planId, alice));
        assertEq(subs.earnings(payee), 10e6);
        assertEq(usdt.balanceOf(alice), 90e6);

        // Renewing while active extends from the current expiry.
        vm.warp(block.timestamp + 10 days);
        vm.prank(alice);
        subs.subscribe(planId, 1);
        assertEq(subs.expiry(planId, alice), exp1 + 30 days);

        // After it lapses, a renewal starts from now.
        vm.warp(exp1 + 30 days + 5);
        assertFalse(subs.isActive(planId, alice));
        vm.prank(alice);
        subs.subscribe(planId, 1);
        assertEq(subs.expiry(planId, alice), block.timestamp + 30 days);

        vm.prank(payee);
        subs.claim();
        assertEq(usdt.balanceOf(payee), 20e6);
        vm.expectRevert(CerebrSubscriptions.NothingToClaim.selector);
        vm.prank(payee);
        subs.claim();
    }

    function test_expiresExactlyAtExpiry() public {
        vm.prank(alice);
        subs.subscribe(planId, 1);
        uint64 e = subs.expiry(planId, alice);
        vm.warp(e - 1);
        assertTrue(subs.isActive(planId, alice));
        vm.warp(e);
        assertFalse(subs.isActive(planId, alice));
    }

    function test_subscribe_errors() public {
        vm.expectRevert(CerebrSubscriptions.ZeroPeriods.selector);
        vm.prank(alice);
        subs.subscribe(planId, 0);
        vm.expectRevert(CerebrSubscriptions.UnknownPlan.selector);
        vm.prank(alice);
        subs.subscribe(9, 1);
        address broke = makeAddr("broke");
        vm.expectRevert();
        vm.prank(broke);
        subs.subscribe(planId, 1);
        uint256 huge = subs.createPlan(payee, 0, type(uint64).max, "huge");
        vm.expectRevert(CerebrSubscriptions.ExpiryOverflow.selector);
        vm.prank(alice);
        subs.subscribe(huge, 1);
    }

    function test_freePlan() public {
        uint256 free = subs.createPlan(payee, 0, 1 days, "trial");
        vm.prank(makeAddr("nobody"));
        subs.subscribe(free, 3);
        assertTrue(subs.isActive(free, makeAddr("nobody")));
        assertEq(subs.earnings(payee), 0);
    }

    function testFuzz_subscribe(uint32 periods, uint64 price) public {
        periods = uint32(bound(periods, 1, 1000));
        uint256 p = bound(price, 0, 1e9);
        uint256 id = subs.createPlan(payee, p, 7 days, "fuzz");
        usdt.mint(alice, p * periods);
        vm.prank(alice);
        subs.subscribe(id, periods);
        assertEq(subs.earnings(payee), p * periods);
        assertEq(subs.expiry(id, alice), block.timestamp + uint256(periods) * 7 days);
    }
}
