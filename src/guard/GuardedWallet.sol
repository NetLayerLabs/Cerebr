// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ICerebrCircuits, LibSafeEval} from "../oracle/ICerebrCircuits.sol";

/// @title GuardedWallet
/// @notice A wallet guardrail for AI agents. The owner funds the wallet and appoints an operator (the agent).
///         The operator can only move tokens when a taped-out policy circuit approves the spend. Before each
///         transfer the wallet derives three input bits and runs one eval of the policy:
///           bit 0  the recipient is allowlisted
///           bit 1  amount <= the token's perTxCap
///           bit 2  spent24h(token) + amount <= the token's dailyCap
///         Output bit 0 = 1 approves. A 3-input AND (all rules must hold) is the canonical policy.
/// @dev Fails closed: a policy that reverts, runs out of its gas budget or returns malformed data blocks the
///      spend, and so does a token the owner has not set caps for. A blocked spend emits Blocked and returns
///      false; it never reverts, so an agent can log it.
///      Caps are per token, in that token's units. The daily cap is a rolling window made of 25 hourly buckets
///      (UTC hours, block.timestamp / 1 hours): a spend counts against the cap for the hour it happened in and
///      the 24 full hours after it, so it drops out between 24 and 25 hours after it was made. Guarantee: the
///      spends made at times within any 24-hour span [t - 24h, t] (both ends included) add up to at most the
///      daily cap, because the last spend of the span saw all the earlier ones counted. The cost is that the
///      window is up to one hour longer than 24 hours. State is updated before the token transfer, and
///      spend / withdraw are nonReentrant.
contract GuardedWallet is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Gas budget of one policy eval (TapeOut eval costs ~50k + ~2.5k gas per flattened gate).
    uint256 public constant POLICY_GAS = 1_000_000;
    uint32 public constant POLICY_INPUTS = 3;
    /// @notice The rolling window is BUCKETS buckets of BUCKET seconds: this hour and the 24 before it.
    uint256 public constant BUCKET = 1 hours;
    uint256 public constant BUCKETS = 25;

    ICerebrCircuits public immutable circuits;
    address public immutable owner;
    address public operator;
    uint256 public policyCircuit;
    mapping(address to => bool) public allowed;

    struct Caps {
        uint128 perTxCap;
        uint128 dailyCap;
        bool set;
    }

    struct Bucket {
        uint32 hour; // block.timestamp / BUCKET
        uint224 spent;
    }

    mapping(address token => Caps) internal _caps;
    mapping(address token => Bucket[25]) internal _buckets;

    event Spent(address indexed token, address indexed to, uint256 amount, bytes inputs);
    event Blocked(address indexed token, address indexed to, uint256 amount, bytes inputs, bytes verdict);
    event AllowedSet(address indexed to, bool ok);
    event CapsSet(address indexed token, uint256 perTxCap, uint256 dailyCap);
    event CapsCleared(address indexed token);
    event PolicySet(uint256 indexed circuitId);
    event OperatorSet(address indexed operator);
    event Withdrawn(address indexed token, uint256 amount);

    error ZeroAddress();
    error NotOwner();
    error NotOperator();
    error BadPolicy();
    error CapTooHigh();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        address circuits_,
        address owner_,
        address operator_,
        uint256 policyCircuit_,
        address token_,
        uint256 perTxCap_,
        uint256 dailyCap_
    ) {
        if (circuits_ == address(0) || owner_ == address(0) || token_ == address(0)) revert ZeroAddress();
        circuits = ICerebrCircuits(circuits_);
        owner = owner_;
        operator = operator_;
        _setPolicy(policyCircuit_);
        _setCaps(token_, perTxCap_, dailyCap_);
        emit OperatorSet(operator_);
    }

    // ------------------------------------------------------------------ operator

    /// @notice Ask the policy, then transfer `amount` of `token` to `to` if it approves.
    /// @return approved False when blocked (nothing moved, Blocked emitted).
    function spend(address token, address to, uint256 amount) external nonReentrant returns (bool approved) {
        if (msg.sender != operator) revert NotOperator();
        Caps memory c = _caps[token];
        uint256 spent = _spentInWindow(token);
        bytes memory inputs = new bytes(1);
        inputs[0] = bytes1(_bits(c, to, amount, spent));

        (bool ok, bytes memory verdict) = LibSafeEval.tryEval(address(circuits), policyCircuit, inputs, POLICY_GAS);
        approved = ok && verdict.length != 0 && (uint8(verdict[0]) & 1) == 1;
        // The policy is authoritative; the only extra refusals are a token without caps, a zero recipient and
        // a counter overflow.
        if (approved && (!c.set || to == address(0) || amount > type(uint224).max - spent)) approved = false;
        if (!approved) {
            emit Blocked(token, to, amount, inputs, verdict);
            return false;
        }

        _record(token, amount);
        emit Spent(token, to, amount, inputs);
        IERC20(token).safeTransfer(to, amount);
    }

    // ------------------------------------------------------------------ owner

    function setAllowed(address to, bool ok) external onlyOwner {
        allowed[to] = ok;
        emit AllowedSet(to, ok);
    }

    /// @notice Set the caps of one token (in its own units). Tokens without caps cannot be spent.
    function setCaps(address token, uint256 perTxCap_, uint256 dailyCap_) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
        _setCaps(token, perTxCap_, dailyCap_);
    }

    /// @notice Remove a token's caps, which blocks every spend of it.
    function clearCaps(address token) external onlyOwner {
        delete _caps[token];
        emit CapsCleared(token);
    }

    function setPolicy(uint256 circuitId) external onlyOwner {
        _setPolicy(circuitId);
    }

    function setOperator(address operator_) external onlyOwner {
        operator = operator_;
        emit OperatorSet(operator_);
    }

    /// @notice Pull tokens back to the owner (no policy check).
    function withdraw(address token, uint256 amount) external onlyOwner nonReentrant {
        emit Withdrawn(token, amount);
        IERC20(token).safeTransfer(owner, amount);
    }

    // ------------------------------------------------------------------ views

    /// @notice A token's caps; `set` is false when the token has none (it is blocked).
    function caps(address token) external view returns (uint256 perTxCap, uint256 dailyCap, bool set) {
        Caps memory c = _caps[token];
        return (c.perTxCap, c.dailyCap, c.set);
    }

    /// @notice Amount of `token` counted against the daily cap now: spends in this hour and the 24 before it,
    ///         which includes every spend of the last 24 hours.
    function spent24h(address token) external view returns (uint256) {
        return _spentInWindow(token);
    }

    /// @notice When the oldest spend still in the window drops out (0 when nothing is in the window).
    function windowResetsAt(address token) external view returns (uint256) {
        uint256 nowHour = block.timestamp / BUCKET;
        Bucket[25] storage bs = _buckets[token];
        uint256 oldest = type(uint256).max;
        for (uint256 i; i < BUCKETS; ++i) {
            Bucket memory b = bs[i];
            if (b.spent != 0 && nowHour - b.hour < BUCKETS && b.hour < oldest) oldest = b.hour;
        }
        return oldest == type(uint256).max ? 0 : (oldest + BUCKETS) * BUCKET;
    }

    /// @notice The policy input byte `spend(token, to, amount)` would send right now.
    function previewInputs(address token, address to, uint256 amount) external view returns (uint8 bits) {
        return _bits(_caps[token], to, amount, _spentInWindow(token));
    }

    // ------------------------------------------------------------------ internals

    function _bits(Caps memory c, address to, uint256 amount, uint256 spent) internal view returns (uint8 bits) {
        if (allowed[to]) bits |= 1;
        if (c.set && amount <= c.perTxCap) bits |= 2;
        if (c.set && amount <= c.dailyCap && spent <= c.dailyCap - amount) bits |= 4;
    }

    function _spentInWindow(address token) internal view returns (uint256 total) {
        uint256 nowHour = block.timestamp / BUCKET;
        Bucket[25] storage bs = _buckets[token];
        for (uint256 i; i < BUCKETS; ++i) {
            Bucket memory b = bs[i];
            if (b.spent != 0 && nowHour - b.hour < BUCKETS) total += b.spent;
        }
    }

    function _record(address token, uint256 amount) internal {
        uint256 nowHour = block.timestamp / BUCKET;
        Bucket storage b = _buckets[token][nowHour % BUCKETS];
        // forge-lint: disable-next-line(unsafe-typecast)
        uint32 h = uint32(nowHour); // hours since 1970 fit in 32 bits for ~490,000 years
        if (b.hour != h) {
            b.hour = h;
            // forge-lint: disable-next-line(unsafe-typecast)
            b.spent = uint224(amount); // amount <= type(uint224).max - spent, checked in spend
        } else {
            // forge-lint: disable-next-line(unsafe-typecast)
            b.spent += uint224(amount); // the window total (which includes b.spent) + amount fits, checked in spend
        }
    }

    function _setPolicy(uint256 circuitId) internal {
        (uint32 nIn, uint32 nOut, uint32 nState,) = circuits.circuitInfo(circuitId);
        if (nIn != POLICY_INPUTS || nOut == 0 || nState != 0) revert BadPolicy();
        policyCircuit = circuitId;
        emit PolicySet(circuitId);
    }

    function _setCaps(address token, uint256 perTxCap_, uint256 dailyCap_) internal {
        if (perTxCap_ > type(uint128).max || dailyCap_ > type(uint128).max) revert CapTooHigh();
        // forge-lint: disable-next-line(unsafe-typecast)
        _caps[token] = Caps(uint128(perTxCap_), uint128(dailyCap_), true); // both <= uint128 max, checked above
        emit CapsSet(token, perTxCap_, dailyCap_);
    }
}
