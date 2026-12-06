// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title CerebrSubscriptions
/// @notice Prepaid USDT subscription plans (the paid signal feed, the hosted keeper, or anything else). Anyone
///         can create a plan with a payee, a price per period and a period length. Subscribers prepay whole
///         periods; the payment accrues to the payee, who pulls it with `claim`. Services check `isActive`.
/// @dev Plans are immutable once created. No admin, no refunds, no upgradeability.
contract CerebrSubscriptions is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable usdt;

    struct Plan {
        address payee;
        uint64 period;
        uint256 pricePerPeriod;
        string name;
    }

    Plan[] internal _plans;
    mapping(uint256 planId => mapping(address user => uint64)) internal _expiry;
    mapping(address payee => uint256) public earnings;

    event PlanCreated(uint256 indexed planId, address indexed payee, uint256 pricePerPeriod, uint64 period, string name);
    event Subscribed(uint256 indexed planId, address indexed user, uint32 periods, uint64 expiry);
    event Claimed(address indexed payee, uint256 amount);

    error ZeroAddress();
    error BadPeriod();
    error UnknownPlan();
    error ZeroPeriods();
    error ExpiryOverflow();
    error NothingToClaim();

    constructor(address usdt_) {
        if (usdt_ == address(0)) revert ZeroAddress();
        usdt = IERC20(usdt_);
    }

    function createPlan(address payee, uint256 pricePerPeriod, uint64 period, string calldata name)
        external
        returns (uint256 planId)
    {
        if (payee == address(0)) revert ZeroAddress();
        if (period == 0) revert BadPeriod();
        planId = _plans.length;
        _plans.push(Plan(payee, period, pricePerPeriod, name));
        emit PlanCreated(planId, payee, pricePerPeriod, period, name);
    }

    /// @notice Prepay `periods` periods. Extends from max(now, current expiry).
    function subscribe(uint256 planId, uint32 periods) external nonReentrant {
        if (planId >= _plans.length) revert UnknownPlan();
        if (periods == 0) revert ZeroPeriods();
        Plan storage p = _plans[planId];
        uint256 cost = p.pricePerPeriod * periods;

        uint256 start = _expiry[planId][msg.sender];
        if (start < block.timestamp) start = block.timestamp;
        uint256 next = start + uint256(p.period) * periods;
        if (next > type(uint64).max) revert ExpiryOverflow();
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 exp = uint64(next); // checked above
        _expiry[planId][msg.sender] = exp;

        if (cost != 0) {
            earnings[p.payee] += cost;
            usdt.safeTransferFrom(msg.sender, address(this), cost);
        }
        emit Subscribed(planId, msg.sender, periods, exp);
    }

    function expiry(uint256 planId, address user) external view returns (uint64) {
        return _expiry[planId][user];
    }

    function isActive(uint256 planId, address user) external view returns (bool) {
        return _expiry[planId][user] > block.timestamp;
    }

    function plan(uint256 planId)
        external
        view
        returns (address payee, uint256 pricePerPeriod, uint64 period, string memory name)
    {
        if (planId >= _plans.length) revert UnknownPlan();
        Plan storage p = _plans[planId];
        return (p.payee, p.pricePerPeriod, p.period, p.name);
    }

    function planCount() external view returns (uint256) {
        return _plans.length;
    }

    function claim() external nonReentrant {
        uint256 amount = earnings[msg.sender];
        if (amount == 0) revert NothingToClaim();
        earnings[msg.sender] = 0;
        emit Claimed(msg.sender, amount);
        usdt.safeTransfer(msg.sender, amount);
    }
}
