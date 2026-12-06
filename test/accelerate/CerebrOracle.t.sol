// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {CerebrOracle} from "../../src/oracle/CerebrOracle.sol";
import {MockCircuits} from "./mocks/MockCircuits.sol";
import {MockUSDT, ReentrantToken} from "./mocks/MockUSDT.sol";
import {Attacker} from "./mocks/Attacker.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract CerebrOracleTest is Test {
    MockCircuits circuits;
    MockUSDT usdt;
    CerebrOracle oracle;

    address treasury = makeAddr("treasury");
    address creator = makeAddr("creator");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    uint256 andId;
    uint256 orId;
    uint256 latchId;

    event Asked(
        uint256 indexed circuitId,
        address indexed caller,
        address indexed creator,
        bytes inputs,
        bytes output,
        uint256 paid,
        uint64 callIndex
    );
    event PriceSet(uint256 indexed circuitId, address indexed owner, uint256 price);
    event PriceIncreaseScheduled(uint256 indexed circuitId, address indexed owner, uint256 price, uint64 effectiveAt);

    uint256 constant ANY = type(uint256).max;

    function setUp() public {
        circuits = new MockCircuits();
        usdt = new MockUSDT();
        oracle = new CerebrOracle(address(circuits), address(usdt), treasury, 1000);
        andId = circuits.add(creator, 2, 1, 0, MockCircuits.Fn.And);
        orId = circuits.add(creator, 2, 1, 0, MockCircuits.Fn.Or);
        latchId = circuits.add(creator, 2, 1, 1, MockCircuits.Fn.And);
        usdt.mint(alice, 1_000e6);
        vm.prank(alice);
        usdt.approve(address(oracle), type(uint256).max);
    }

    function _deposit(address who, uint256 amt) internal {
        vm.prank(who);
        oracle.deposit(amt);
    }

    function test_constructorChecks() public {
        vm.expectRevert(CerebrOracle.BpsTooHigh.selector);
        new CerebrOracle(address(circuits), address(usdt), treasury, 2001);
        vm.expectRevert(CerebrOracle.ZeroAddress.selector);
        new CerebrOracle(address(0), address(usdt), treasury, 0);
        vm.expectRevert(CerebrOracle.ZeroAddress.selector);
        new CerebrOracle(address(circuits), address(usdt), address(0), 0);
        CerebrOracle o = new CerebrOracle(address(circuits), address(usdt), treasury, 2000);
        assertEq(o.protocolBps(), 2000);
    }

    function test_setPrice_onlyOwner() public {
        vm.expectRevert(CerebrOracle.NotCircuitOwner.selector);
        vm.prank(alice);
        oracle.setPrice(andId, 1e6);

        // An increase is scheduled, not applied.
        vm.expectEmit(true, true, false, true);
        emit PriceIncreaseScheduled(andId, creator, 1e6, uint64(block.timestamp + 1 hours));
        vm.prank(creator);
        oracle.setPrice(andId, 1e6);
        assertEq(oracle.priceOf(andId), 0);
        vm.warp(block.timestamp + oracle.PRICE_DELAY());
        assertEq(oracle.priceOf(andId), 1e6);

        // A decrease applies at once.
        vm.expectEmit(true, true, false, true);
        emit PriceSet(andId, creator, 5e5);
        vm.prank(creator);
        oracle.setPrice(andId, 5e5);
        assertEq(oracle.priceOf(andId), 5e5);

        vm.expectRevert(CerebrOracle.PriceTooHigh.selector);
        vm.prank(creator);
        oracle.setPrice(andId, uint256(type(uint128).max) + 1);
    }

    function test_priceIncrease_delayedAndVisible() public {
        vm.prank(creator);
        oracle.setPrice(andId, 1e6);
        vm.warp(block.timestamp + 1 hours);
        uint64 at = uint64(block.timestamp + 1 hours);
        vm.prank(creator);
        oracle.setPrice(andId, 3e6);
        (uint256 pp, uint64 pat) = oracle.pendingPriceOf(andId);
        assertEq(pp, 3e6);
        assertEq(pat, at);
        assertEq(oracle.priceOf(andId), 1e6);
        vm.warp(at - 1);
        assertEq(oracle.priceOf(andId), 1e6);
        vm.warp(at);
        assertEq(oracle.priceOf(andId), 3e6);
        (pp, pat) = oracle.pendingPriceOf(andId);
        assertEq(pp, 0);
        assertEq(pat, 0);
        // A decrease cancels a pending increase.
        vm.prank(creator);
        oracle.setPrice(andId, 4e6);
        vm.prank(creator);
        oracle.setPrice(andId, 2e6);
        assertEq(oracle.priceOf(andId), 2e6);
        (pp,) = oracle.pendingPriceOf(andId);
        assertEq(pp, 0);
        vm.warp(block.timestamp + 2 hours);
        assertEq(oracle.priceOf(andId), 2e6);
        // A second increase restarts the delay.
        vm.prank(creator);
        oracle.setPrice(andId, 5e6);
        vm.warp(block.timestamp + 30 minutes);
        vm.prank(creator);
        oracle.setPrice(andId, 6e6);
        vm.warp(block.timestamp + 45 minutes);
        assertEq(oracle.priceOf(andId), 2e6);
        vm.warp(block.timestamp + 15 minutes);
        assertEq(oracle.priceOf(andId), 6e6);
    }

    function test_frontRunPriceRaise_cannotDrainCredits() public {
        vm.prank(creator);
        oracle.setPrice(andId, 1e4);
        vm.warp(block.timestamp + 1 hours);
        _deposit(alice, 100e6);
        // The owner front-runs alice's ask with a huge raise: it is only scheduled, she pays the old price.
        vm.prank(creator);
        oracle.setPrice(andId, 100e6);
        vm.prank(alice);
        oracle.ask(andId, hex"03", 1e4);
        assertEq(oracle.credits(alice), 100e6 - 1e4);
        // Even after the delay, her maxPrice protects her.
        vm.warp(block.timestamp + 1 hours);
        vm.expectRevert(abi.encodeWithSelector(CerebrOracle.PriceAboveMax.selector, 100e6, 1e4));
        vm.prank(alice);
        oracle.ask(andId, hex"03", 1e4);
        assertEq(oracle.credits(alice), 100e6 - 1e4);
    }

    function test_setPrice_unknownCircuitReverts() public {
        vm.expectRevert();
        vm.prank(creator);
        oracle.setPrice(999, 1);
    }

    function test_depositWithdraw() public {
        _deposit(alice, 10e6);
        assertEq(oracle.credits(alice), 10e6);
        assertEq(usdt.balanceOf(address(oracle)), 10e6);
        vm.expectRevert(abi.encodeWithSelector(CerebrOracle.InsufficientCredits.selector, 10e6, 11e6));
        vm.prank(alice);
        oracle.withdrawCredits(11e6);
        vm.prank(alice);
        oracle.withdrawCredits(4e6);
        assertEq(oracle.credits(alice), 6e6);
        assertEq(usdt.balanceOf(alice), 994e6);
        vm.expectRevert(CerebrOracle.ZeroAmount.selector);
        vm.prank(alice);
        oracle.deposit(0);
    }

    function test_ask_freeCircuit() public {
        vm.prank(bob);
        bytes memory out = oracle.ask(andId, hex"03", ANY);
        assertEq(out, hex"01");
        vm.prank(bob);
        out = oracle.ask(andId, hex"01", ANY);
        assertEq(out, hex"00");
        (uint64 calls, uint256 rev) = oracle.stats(andId);
        assertEq(calls, 2);
        assertEq(rev, 0);
    }

    function test_ask_paidSplitsAndClaims() public {
        vm.prank(creator);
        oracle.setPrice(orId, 1e6);
        vm.warp(block.timestamp + oracle.PRICE_DELAY()); // increases take effect after the delay
        _deposit(alice, 5e6);

        vm.expectEmit(true, true, true, true);
        emit Asked(orId, alice, creator, hex"02", hex"01", 1e6, 0);
        vm.prank(alice);
        bytes memory out = oracle.ask(orId, hex"02", ANY);
        assertEq(out, hex"01");

        assertEq(oracle.credits(alice), 4e6);
        assertEq(oracle.earnings(creator), 900_000);
        assertEq(oracle.earnings(treasury), 100_000);
        (uint64 calls, uint256 rev) = oracle.stats(orId);
        assertEq(calls, 1);
        assertEq(rev, 1e6);

        vm.prank(creator);
        oracle.claim();
        assertEq(usdt.balanceOf(creator), 900_000);
        assertEq(oracle.earnings(creator), 0);
        vm.prank(treasury);
        oracle.claim();
        assertEq(usdt.balanceOf(treasury), 100_000);
        vm.expectRevert(CerebrOracle.NothingToClaim.selector);
        vm.prank(creator);
        oracle.claim();
        // Solvency: what is left in the contract equals the outstanding credits.
        assertEq(usdt.balanceOf(address(oracle)), oracle.credits(alice));
    }

    function test_ask_insufficientCredits() public {
        vm.prank(creator);
        oracle.setPrice(andId, 2e6);
        vm.warp(block.timestamp + oracle.PRICE_DELAY()); // increases take effect after the delay
        _deposit(alice, 1e6);
        vm.expectRevert(abi.encodeWithSelector(CerebrOracle.InsufficientCredits.selector, 1e6, 2e6));
        vm.prank(alice);
        oracle.ask(andId, hex"03", ANY);
    }

    function test_ask_creatorIsCurrentOwner() public {
        vm.prank(creator);
        oracle.setPrice(andId, 1e6);
        vm.warp(block.timestamp + oracle.PRICE_DELAY()); // increases take effect after the delay
        circuits.setOwner(andId, bob);
        _deposit(alice, 1e6);
        vm.prank(alice);
        oracle.ask(andId, hex"03", ANY);
        assertEq(oracle.earnings(bob), 900_000);
        assertEq(oracle.earnings(creator), 0);
        // The new owner can reprice; the old one cannot.
        vm.expectRevert(CerebrOracle.NotCircuitOwner.selector);
        vm.prank(creator);
        oracle.setPrice(andId, 0);
        vm.prank(bob);
        oracle.setPrice(andId, 0);
    }

    function test_ask_evalRevertChargesNothing() public {
        vm.prank(creator);
        oracle.setPrice(latchId, 1e6);
        vm.warp(block.timestamp + oracle.PRICE_DELAY()); // increases take effect after the delay
        _deposit(alice, 1e6);
        vm.expectRevert(bytes("has latch: use step"));
        vm.prank(alice);
        oracle.ask(latchId, hex"03", ANY);
        assertEq(oracle.credits(alice), 1e6);
        (uint64 calls,) = oracle.stats(latchId);
        assertEq(calls, 0);
    }

    function test_askView_free() public {
        vm.prank(creator);
        oracle.setPrice(andId, 1e6);
        vm.warp(block.timestamp + oracle.PRICE_DELAY()); // increases take effect after the delay
        assertEq(oracle.askView(andId, hex"03"), hex"01");
        assertEq(oracle.askView(andId, hex"02"), hex"00");
    }

    function test_callIndexIncrements() public {
        for (uint64 i; i < 3; ++i) {
            vm.expectEmit(true, true, true, true);
            emit Asked(andId, bob, creator, hex"03", hex"01", 0, i);
            vm.prank(bob);
            oracle.ask(andId, hex"03", ANY);
        }
    }

    function test_creatorAndTreasurySameAddress() public {
        CerebrOracle o = new CerebrOracle(address(circuits), address(usdt), creator, 1500);
        vm.prank(creator);
        o.setPrice(andId, 1e6);
        vm.warp(block.timestamp + oracle.PRICE_DELAY()); // increases take effect after the delay
        vm.startPrank(alice);
        usdt.approve(address(o), 1e6);
        o.deposit(1e6);
        o.ask(andId, hex"03", ANY);
        vm.stopPrank();
        assertEq(o.earnings(creator), 1e6);
    }

    function testFuzz_feeSplit(uint256 price, uint16 bps, uint8 n) public {
        bps = uint16(bound(bps, 0, 2000));
        price = bound(price, 0, 1e15);
        n = uint8(bound(n, 1, 8));
        CerebrOracle o = new CerebrOracle(address(circuits), address(usdt), treasury, bps);
        vm.prank(creator);
        o.setPrice(andId, price);
        vm.warp(block.timestamp + oracle.PRICE_DELAY()); // increases take effect after the delay
        uint256 total = price * n;
        usdt.mint(bob, total);
        vm.startPrank(bob);
        usdt.approve(address(o), total);
        if (total != 0) o.deposit(total);
        for (uint256 i; i < n; ++i) {
            o.ask(andId, hex"03", ANY);
        }
        vm.stopPrank();
        uint256 protocolEach = (price * bps) / 10_000;
        assertEq(o.earnings(treasury), protocolEach * n);
        assertEq(o.earnings(creator) + o.earnings(treasury), total);
        assertEq(o.credits(bob), 0);
        assertLe(o.earnings(treasury) * 10_000, total * bps);
        (uint64 calls, uint256 rev) = o.stats(andId);
        assertEq(calls, n);
        assertEq(rev, total);
        assertEq(usdt.balanceOf(address(o)), total);
    }

    function test_claim_reentrancyBlocked() public {
        ReentrantToken re = new ReentrantToken();
        CerebrOracle o = new CerebrOracle(address(circuits), address(re), treasury, 0);
        Attacker atk = new Attacker();
        circuits.setOwner(andId, address(atk));
        atk.exec(address(o), abi.encodeCall(CerebrOracle.setPrice, (andId, 1e6)));
        vm.warp(block.timestamp + oracle.PRICE_DELAY()); // increases take effect after the delay

        re.mint(alice, 10e6);
        vm.startPrank(alice);
        re.approve(address(o), 10e6);
        o.deposit(2e6);
        o.ask(andId, hex"03", ANY);
        o.ask(andId, hex"03", ANY);
        vm.stopPrank();
        assertEq(o.earnings(address(atk)), 2e6);

        atk.setAgain(address(o), abi.encodeCall(CerebrOracle.claim, ()));
        re.arm(address(atk), abi.encodeCall(Attacker.reenter, ()));
        atk.exec(address(o), abi.encodeCall(CerebrOracle.claim, ()));
        assertTrue(re.reentered());
        assertFalse(atk.againOk());
        assertEq(bytes4(atk.againRet()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        assertEq(re.balanceOf(address(atk)), 2e6);
        assertEq(o.earnings(address(atk)), 0);
    }

    function test_gas_ask() public {
        vm.prank(creator);
        oracle.setPrice(andId, 1e6);
        vm.warp(block.timestamp + oracle.PRICE_DELAY()); // increases take effect after the delay
        _deposit(alice, 10e6);
        vm.prank(alice);
        oracle.ask(andId, hex"03", ANY); // warm the earnings slots
        vm.prank(alice);
        uint256 g = gasleft();
        oracle.ask(andId, hex"03", ANY);
        emit log_named_uint("gas ask (paid, warm, mock eval)", g - gasleft());
    }
}
