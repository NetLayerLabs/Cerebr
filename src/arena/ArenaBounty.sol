// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {INeuralArena} from "./INeuralArena.sol";

/// @notice The NeuralArena game counter (`gameCount` is a public variable of src/arena/NeuralArena.sol, the last
///         assigned game id; it is not part of INeuralArena).
interface IArenaGameCount {
    function gameCount() external view returns (uint256);
}

/// @title ArenaBounty
/// @notice "Beat the Bot": a trustless USDT prize for the first human win against the NeuralArena bot.
///         Anyone can add USDT to the pot with `fund` (the Cerebr team funds it from its team wallet and discloses
///         it). The whole pot goes to the player of the first eligible NeuralArena game whose result is
///         `Status.HumanWon`. Anyone may call `claim(gameId)`; the USDT is always paid to that game's player as
///         recorded by the arena, never to the caller. One winner only: after a claim the contract is closed.
/// @dev Rules, all checked onchain against `arena.gameState(gameId)`:
///        - eligible games are `gameId >= firstEligibleGameId`, and `firstEligibleGameId` is above every game that
///          existed at deploy (it defaults to `arena.gameCount() + 1`), so only games started after this contract
///          was deployed count;
///        - the game's status must be HumanWon (INeuralArena.Status value 2); it is final once set;
///        - the pot must be non-empty, nobody has claimed yet, and `block.timestamp < expiresAt`.
///      Expiry: if nobody has claimed by `expiresAt`, every funder can take back exactly what they contributed
///      (`withdraw()` to themselves, or `sweep(to)` to another address). USDT sent to the contract directly
///      (without `fund`) is part of the pot paid to a winner, but it has no funder of record, so it cannot be
///      withdrawn after expiry. No admin, no owner, no upgrade path.
contract ArenaBounty is ReentrancyGuard {
    using SafeERC20 for IERC20;

    INeuralArena public immutable arena;
    IERC20 public immutable usdt;
    /// @notice The lowest game id that can win the prize (every game started after deploy has an id at or above it).
    uint256 public immutable firstEligibleGameId;
    /// @notice After this timestamp nobody can claim, and funders can withdraw their contributions if unclaimed.
    uint64 public immutable expiresAt;

    /// @notice USDT each address has added with `fund` and not withdrawn.
    mapping(address funder => uint256) public contributions;
    /// @notice Sum of all live contributions (the withdrawable part of the pot before a claim).
    uint256 public totalContributed;

    address internal _winner;
    uint256 internal _winningGameId;
    uint256 public paid;
    bool public closed;

    event Funded(address indexed funder, uint256 amount);
    event Claimed(address indexed winner, uint256 indexed gameId, uint256 amount);
    event Withdrawn(address indexed funder, uint256 amount);

    error ZeroAddress();
    error ZeroAmount();
    error BadExpiry();
    error GameAlreadyStarted(uint256 firstEligibleGameId, uint256 gameCount);
    error Closed();
    error Expired();
    error NotExpired();
    error IneligibleGame(uint256 gameId, uint256 firstEligibleGameId);
    error NotHumanWin(uint256 gameId, INeuralArena.Status status);
    error EmptyPot();
    error NothingToWithdraw();

    /// @param arena_ The NeuralArena (X Layer: 0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD).
    /// @param usdt_ The prize token (X Layer USDT, 6 decimals).
    /// @param firstEligibleGameId_ 0 = `arena.gameCount() + 1` (the next game). Otherwise it must be above every
    ///        game already started, so a past game can never win.
    /// @param expiresAt_ Claim deadline and start of funder withdrawals; must be in the future.
    constructor(address arena_, address usdt_, uint256 firstEligibleGameId_, uint64 expiresAt_) {
        if (arena_ == address(0) || usdt_ == address(0)) revert ZeroAddress();
        if (expiresAt_ <= block.timestamp) revert BadExpiry();
        uint256 count = IArenaGameCount(arena_).gameCount();
        if (firstEligibleGameId_ == 0) {
            firstEligibleGameId_ = count + 1;
        } else if (firstEligibleGameId_ <= count) {
            revert GameAlreadyStarted(firstEligibleGameId_, count);
        }
        arena = INeuralArena(arena_);
        usdt = IERC20(usdt_);
        firstEligibleGameId = firstEligibleGameId_;
        expiresAt = expiresAt_;
    }

    // ------------------------------------------------------------------ views

    /// @notice The prize a winner would receive now (0 once claimed).
    function pot() public view returns (uint256) {
        if (closed) return 0;
        return usdt.balanceOf(address(this));
    }

    /// @notice The winner and the winning game id, or (address(0), 0) while unclaimed.
    function winner() external view returns (address, uint256 gameId) {
        return (_winner, _winningGameId);
    }

    /// @notice Whether `claim(gameId)` would succeed now.
    function canClaim(uint256 gameId) external view returns (bool) {
        if (closed || block.timestamp >= expiresAt || gameId < firstEligibleGameId) return false;
        if (usdt.balanceOf(address(this)) == 0) return false;
        INeuralArena.Game memory g = arena.gameState(gameId);
        return g.status == INeuralArena.Status.HumanWon && g.player != address(0);
    }

    // ------------------------------------------------------------------ actions

    /// @notice Add `amount` USDT to the pot (needs an approval). Recorded as the caller's contribution.
    function fund(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (closed) revert Closed();
        if (block.timestamp >= expiresAt) revert Expired();
        uint256 before = usdt.balanceOf(address(this));
        usdt.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = usdt.balanceOf(address(this)) - before;
        contributions[msg.sender] += received;
        totalContributed += received;
        emit Funded(msg.sender, received);
    }

    /// @notice Pay the whole pot to the player of `gameId` if it is an eligible human win. Callable by anyone.
    function claim(uint256 gameId) external nonReentrant {
        if (closed) revert Closed();
        if (block.timestamp >= expiresAt) revert Expired();
        if (gameId < firstEligibleGameId) revert IneligibleGame(gameId, firstEligibleGameId);
        INeuralArena.Game memory g = arena.gameState(gameId);
        if (g.status != INeuralArena.Status.HumanWon || g.player == address(0)) revert NotHumanWin(gameId, g.status);
        uint256 amount = usdt.balanceOf(address(this));
        if (amount == 0) revert EmptyPot();

        closed = true;
        _winner = g.player;
        _winningGameId = gameId;
        paid = amount;
        totalContributed = 0;
        emit Claimed(g.player, gameId, amount);
        usdt.safeTransfer(g.player, amount);
    }

    /// @notice After expiry, with no winner, take back your own contribution.
    function withdraw() external {
        sweep(msg.sender);
    }

    /// @notice After expiry, with no winner, send your own contribution to `to`.
    function sweep(address to) public nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (closed) revert Closed();
        if (block.timestamp < expiresAt) revert NotExpired();
        uint256 amount = contributions[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        contributions[msg.sender] = 0;
        totalContributed -= amount;
        emit Withdrawn(msg.sender, amount);
        usdt.safeTransfer(to, amount);
    }
}
