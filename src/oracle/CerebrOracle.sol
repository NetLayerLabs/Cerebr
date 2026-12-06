// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ICerebrCircuits} from "./ICerebrCircuits.sol";

/// @title CerebrOracle
/// @notice Pay-per-inference for taped-out Cerebr circuits. A circuit's current owner sets a USDT price; any
///         contract or wallet prepays USDT credits and calls `ask(circuitId, inputs, maxPrice)` to get the circuit's
///         verdict onchain. Each paid call splits the price between the circuit's current owner (the
///         creator share) and the protocol treasury (`protocolBps`). Everyone withdraws by pull (`claim`).
/// @dev No admin, no upgradeability. All parameters are immutable. The only call made during `ask` is the
///      eval STATICCALL, after every state update, so there is no reentrancy surface; the token-moving
///      functions are nonReentrant anyway. A revert inside eval (unknown id, latch circuit) reverts the whole
///      ask, so nothing is charged. Prices persist across circuit transfers until the new owner changes them.
///      Price protection: `ask` takes the most the caller agrees to pay (`maxPrice`) and reverts above it, and a
///      price INCREASE only takes effect PRICE_DELAY after `setPrice` (decreases apply at once). An owner can
///      therefore never raise the price in front of a pending ask, and callers see an increase coming.
contract CerebrOracle is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint16 public constant MAX_PROTOCOL_BPS = 2000;
    uint16 internal constant BPS = 10_000;
    /// @notice Upper bound on a price (keeps the per-circuit revenue counter overflow-free).
    uint256 public constant MAX_PRICE = type(uint128).max;
    /// @notice Delay before a price increase takes effect.
    uint64 public constant PRICE_DELAY = 1 hours;

    ICerebrCircuits public immutable circuits;
    IERC20 public immutable usdt;
    address public immutable treasury;
    uint16 public immutable protocolBps;

    struct Stat {
        uint64 calls;
        uint192 revenue;
    }

    struct Price {
        uint128 current;
        uint128 pending;
        uint64 effectiveAt; // 0 = no pending increase
    }

    mapping(uint256 circuitId => Price) internal _price;
    mapping(address user => uint256) public credits;
    mapping(address who => uint256) public earnings;
    mapping(uint256 circuitId => Stat) internal _stats;

    event PriceSet(uint256 indexed circuitId, address indexed owner, uint256 price);
    event PriceIncreaseScheduled(uint256 indexed circuitId, address indexed owner, uint256 price, uint64 effectiveAt);
    event Deposited(address indexed user, uint256 amount);
    event CreditsWithdrawn(address indexed user, uint256 amount);
    event Asked(
        uint256 indexed circuitId,
        address indexed caller,
        address indexed creator,
        bytes inputs,
        bytes output,
        uint256 paid,
        uint64 callIndex
    );
    event Claimed(address indexed who, uint256 amount);

    error ZeroAddress();
    error BpsTooHigh();
    error NotCircuitOwner();
    error ZeroAmount();
    error InsufficientCredits(uint256 have, uint256 need);
    error NothingToClaim();
    error PriceTooHigh();
    error PriceAboveMax(uint256 price, uint256 maxPrice);

    constructor(address circuits_, address usdt_, address treasury_, uint16 protocolBps_) {
        if (circuits_ == address(0) || usdt_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        if (protocolBps_ > MAX_PROTOCOL_BPS) revert BpsTooHigh();
        circuits = ICerebrCircuits(circuits_);
        usdt = IERC20(usdt_);
        treasury = treasury_;
        protocolBps = protocolBps_;
    }

    // ------------------------------------------------------------------ pricing

    /// @notice Set the price of one `ask` in USDT base units (6 decimals). 0 makes the circuit free.
    ///         A price at or below the current one applies at once (and cancels any pending increase); a higher
    ///         price is scheduled and takes effect PRICE_DELAY from now (a new increase restarts the delay).
    function setPrice(uint256 circuitId, uint256 price) external {
        if (circuits.ownerOf(circuitId) != msg.sender) revert NotCircuitOwner();
        if (price > MAX_PRICE) revert PriceTooHigh();
        uint256 cur = _currentPrice(circuitId);
        Price storage p = _price[circuitId];
        // forge-lint: disable-next-line(unsafe-typecast)
        p.current = uint128(cur); // cur <= MAX_PRICE
        if (price <= cur) {
            // forge-lint: disable-next-line(unsafe-typecast)
            p.current = uint128(price); // price <= MAX_PRICE
            p.pending = 0;
            p.effectiveAt = 0;
            emit PriceSet(circuitId, msg.sender, price);
        } else {
            uint64 at = uint64(block.timestamp) + PRICE_DELAY;
            // forge-lint: disable-next-line(unsafe-typecast)
            p.pending = uint128(price); // price <= MAX_PRICE
            p.effectiveAt = at;
            emit PriceIncreaseScheduled(circuitId, msg.sender, price, at);
        }
    }

    /// @notice The price an `ask` pays right now.
    function priceOf(uint256 circuitId) external view returns (uint256) {
        return _currentPrice(circuitId);
    }

    /// @notice A scheduled increase that has not taken effect yet: (0, 0) when there is none.
    function pendingPriceOf(uint256 circuitId) external view returns (uint256 price, uint64 effectiveAt) {
        Price memory p = _price[circuitId];
        if (p.effectiveAt != 0 && block.timestamp < p.effectiveAt) return (p.pending, p.effectiveAt);
        return (0, 0);
    }

    /// @notice How a price splits: (creator share, protocol share).
    function split(uint256 price) public view returns (uint256 creatorShare, uint256 protocolShare) {
        protocolShare = (price * protocolBps) / BPS;
        creatorShare = price - protocolShare;
    }

    // ------------------------------------------------------------------ credits

    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 before = usdt.balanceOf(address(this));
        usdt.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = usdt.balanceOf(address(this)) - before;
        credits[msg.sender] += received;
        emit Deposited(msg.sender, received);
    }

    function withdrawCredits(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 have = credits[msg.sender];
        if (have < amount) revert InsufficientCredits(have, amount);
        credits[msg.sender] = have - amount;
        emit CreditsWithdrawn(msg.sender, amount);
        usdt.safeTransfer(msg.sender, amount);
    }

    // ------------------------------------------------------------------ inference

    /// @notice Run the circuit on `inputs` (bit-packed LSB-first) and pay its price from the caller's credits.
    /// @param maxPrice The most the caller agrees to pay; reverts PriceAboveMax when the current price is higher.
    function ask(uint256 circuitId, bytes calldata inputs, uint256 maxPrice)
        external
        nonReentrant
        returns (bytes memory output)
    {
        uint256 price = _currentPrice(circuitId);
        if (price > maxPrice) revert PriceAboveMax(price, maxPrice);
        address creator = circuits.ownerOf(circuitId);
        if (price != 0) {
            uint256 have = credits[msg.sender];
            if (have < price) revert InsufficientCredits(have, price);
            credits[msg.sender] = have - price;
            (uint256 creatorShare, uint256 protocolShare) = split(price);
            earnings[creator] += creatorShare;
            earnings[treasury] += protocolShare;
        }
        Stat storage s = _stats[circuitId];
        uint64 callIndex = s.calls;
        s.calls = callIndex + 1;
        // forge-lint: disable-next-line(unsafe-typecast)
        s.revenue += uint192(price); // price <= MAX_PRICE

        output = circuits.eval(circuitId, inputs);
        emit Asked(circuitId, msg.sender, creator, inputs, output, price, callIndex);
    }

    /// @notice Free passthrough to eval, for previews (no charge, no stats).
    function askView(uint256 circuitId, bytes calldata inputs) external view returns (bytes memory) {
        return circuits.eval(circuitId, inputs);
    }

    function stats(uint256 circuitId) external view returns (uint64 calls, uint256 revenue) {
        Stat storage s = _stats[circuitId];
        return (s.calls, s.revenue);
    }

    // ------------------------------------------------------------------ earnings

    /// @notice Withdraw all accrued earnings (creator shares, or the protocol share for the treasury).
    function claim() external nonReentrant {
        uint256 amount = earnings[msg.sender];
        if (amount == 0) revert NothingToClaim();
        earnings[msg.sender] = 0;
        emit Claimed(msg.sender, amount);
        usdt.safeTransfer(msg.sender, amount);
    }

    // ------------------------------------------------------------------ internals

    function _currentPrice(uint256 circuitId) internal view returns (uint256) {
        Price memory p = _price[circuitId];
        if (p.effectiveAt != 0 && block.timestamp >= p.effectiveAt) return p.pending;
        return p.current;
    }
}
