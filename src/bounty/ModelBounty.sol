// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ICerebrCircuits} from "../oracle/ICerebrCircuits.sol";

/// @title ModelBounty
/// @notice Model bounties settled onchain, with no trusted judge. A poster escrows a USDT reward with a spec:
///         a pin shape (nIn, nOut), a gate budget (maxGates) and 1..256 test cases (input, expected output).
///         Anyone who tapes out a circuit that answers every case correctly can win the reward. The contract
///         runs eval() on every case itself.
///
///         Solving, in four steps:
///           1. commit(bountyId, keccak256(abi.encode(bountyId, netlistHash, solver, salt)), refBound)
///              BEFORE taping out, where netlistHash = keccak256(netlist) of the circuit you will tape out and
///              refBound is the highest circuit id the netlist REFs (0 when it has no REF).
///           2. Tape out the netlist, at least one block after the commit.
///           3. reveal(bountyId, circuitId, salt): the contract reads netlist(circuitId), recomputes the
///              commitment, and checks ownership, shape, gate budget, REFs and every case. A valid reveal makes
///              the solver the PROVISIONAL winner and opens a CHALLENGE_WINDOW.
///           4. finalize(bountyId) after the window (anyone can call it) credits the reward to the provisional
///              winner, who withdraws it with claim(to) to any recipient (pull payment, so a winner address the
///              token refuses to pay cannot lock the reward).
///         During the window any valid reveal whose commit is in an EARLIER block replaces the provisional
///         winner (and restarts the window). Equal blocks keep the incumbent.
///
///         Why this stops theft: a winning netlist becomes public at tape-out. A thief who copies it, or tapes
///         out a REF-only wrapper of it, can only commit after seeing it, so after the real solver's commit,
///         and loses any challenge. A thief cannot commit to a wrapper in advance either: every REF in a
///         revealed netlist must target this processor's circuits with an id <= the refBound recorded at
///         commit time, and refBound must be an existing circuit then (circuit ids are sequential), so a REF to
///         a circuit taped out after the commit is rejected. Nested wrappers are caught by the same rule,
///         because each level was taped out after the circuit it wraps.
///
///         The poster can never commit to or win its own bounty. Limit: nothing onchain can tell a general
///         solution from a circuit that only memorizes the listed cases, and a poster can still solve from a
///         second wallet (a sybil). Posters should list enough cases and a tight maxGates that a case lookup
///         circuit does not fit; the app warns when one does.
/// @dev Encoding: each input is exactly ceil(nIn/8) bytes and each expected output exactly ceil(nOut/8) bytes,
///      bit-packed LSB-first, with no bits set above nOut in `expected`. Outputs are compared on their first
///      nOut bits. Commits are accepted until `deadline` (inclusive). With no provisional winner, reveals are
///      accepted until `deadline` and the poster can refund after it. With a provisional winner, challenges are
///      accepted until the window closes (even past the deadline) and there is no refund. A refund is
///      credited to the poster and withdrawn with claim(to) as well.
///      Gas: post requires caseCount * (EVAL_BASE_GAS + maxGates * EVAL_GAS_PER_GATE) <= MAX_REVEAL_GAS, from
///      the measured eval gas (TAPEOUT.md: ~274k at 100 gates, ~2.33M at 1,000 gates), so every reveal fits in
///      a block. No admin, no fees, no upgradeability.
contract ModelBounty is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MAX_CASES = 256;
    /// @notice Largest pin count accepted for nIn and nOut.
    uint32 public constant MAX_PINS = 256;
    /// @notice Eval gas model: EVAL_BASE_GAS + EVAL_GAS_PER_GATE per flattened gate, per case.
    uint256 public constant EVAL_BASE_GAS = 50_000;
    uint256 public constant EVAL_GAS_PER_GATE = 2_500;
    /// @notice Budget for all evals of one reveal.
    uint256 public constant MAX_REVEAL_GAS = 30_000_000;
    /// @notice How long a provisional winner can be challenged by an earlier commit.
    uint64 public constant CHALLENGE_WINDOW = 1 hours;

    ICerebrCircuits public immutable circuits;
    IERC20 public immutable usdt;

    struct Bounty {
        address poster;
        uint32 nIn;
        uint32 nOut;
        uint32 maxGates;
        bool paid;
        bool refunded;
        uint64 deadline;
        address winner; // provisional until paid
        uint64 winnerCommitBlock;
        uint64 challengeEnds;
        uint256 reward;
        uint256 winningCircuit;
        string spec;
        bytes[] inputs;
        bytes[] expected;
    }

    struct Commit {
        uint64 blockNumber;
        uint64 refBound;
    }

    enum Status {
        Open,
        Provisional,
        Paid,
        Expired,
        Refunded
    }

    Bounty[] internal _bounties;
    /// @notice Commits are keyed by the committing address, so copying someone's commitment does nothing.
    mapping(uint256 bountyId => mapping(address solver => mapping(bytes32 commitment => Commit))) public commits;
    /// @notice Rewards and refunds credited to an address, withdrawn with claim(to).
    mapping(address account => uint256) public claimable;

    event Posted(uint256 indexed bountyId, address indexed poster, uint256 reward, uint64 deadline);
    event Committed(uint256 indexed bountyId, address indexed solver, bytes32 commitment, uint64 refBound);
    event Revealed(
        uint256 indexed bountyId,
        address indexed solver,
        uint256 indexed circuitId,
        uint64 commitBlock,
        uint64 challengeEnds,
        address replaced
    );
    event Solved(uint256 indexed bountyId, address indexed winner, uint256 indexed circuitId, uint256 reward);
    event Refunded(uint256 indexed bountyId);
    event Claimed(address indexed account, address indexed to, uint256 amount);

    error ZeroAddress();
    error BadShape();
    error BadCases();
    error BadCase(uint256 index);
    error BadMaxGates();
    error TooCostly(uint256 evalGas, uint256 maxGas);
    error ZeroReward();
    error BadDeadline();
    error UnknownBounty();
    error Closed();
    error NotClosed();
    error AlreadyCommitted();
    error NoCommit();
    error CommitTooFresh();
    error NotEarlier(uint64 commitBlock, uint64 winnerCommitBlock);
    error NotCircuitOwner();
    error ShapeMismatch();
    error TooManyGates(uint256 gates, uint256 maxGates);
    error BadNetlist();
    error ForeignRef(address cpu);
    error RefAfterCommit(uint256 circuitId, uint256 refBound);
    error WrongAnswer(uint256 caseIndex);
    error NoWinner();
    error ChallengeOpen(uint64 challengeEnds);
    error NotPoster();
    error PosterCannotSolve();
    error NothingToClaim();

    constructor(address circuits_, address usdt_) {
        if (circuits_ == address(0) || usdt_ == address(0)) revert ZeroAddress();
        circuits = ICerebrCircuits(circuits_);
        usdt = IERC20(usdt_);
    }

    // ------------------------------------------------------------------ post

    function post(
        uint32 nIn,
        uint32 nOut,
        uint32 maxGates,
        bytes[] calldata inputs,
        bytes[] calldata expected,
        uint256 reward,
        uint64 deadline,
        string calldata spec
    ) external nonReentrant returns (uint256 bountyId) {
        if (nIn == 0 || nOut == 0 || nIn > MAX_PINS || nOut > MAX_PINS) revert BadShape();
        uint256 n = inputs.length;
        if (n == 0 || n > MAX_CASES || expected.length != n) revert BadCases();
        if (maxGates == 0) revert BadMaxGates();
        uint256 evalGas = revealEvalGas(n, maxGates);
        if (evalGas > MAX_REVEAL_GAS) revert TooCostly(evalGas, MAX_REVEAL_GAS);
        if (reward == 0) revert ZeroReward();
        if (deadline <= block.timestamp) revert BadDeadline();
        _validateCases(nIn, nOut, inputs, expected);

        bountyId = _bounties.length;
        Bounty storage b = _bounties.push();
        b.poster = msg.sender;
        b.nIn = nIn;
        b.nOut = nOut;
        b.maxGates = maxGates;
        b.deadline = deadline;
        b.spec = spec;
        for (uint256 i; i < n; ++i) {
            b.inputs.push(inputs[i]);
            b.expected.push(expected[i]);
        }

        uint256 before = usdt.balanceOf(address(this));
        usdt.safeTransferFrom(msg.sender, address(this), reward);
        uint256 received = usdt.balanceOf(address(this)) - before;
        if (received == 0) revert ZeroReward();
        b.reward = received;
        emit Posted(bountyId, msg.sender, received, deadline);
    }

    /// @notice The eval gas a reveal can need: caseCount * (EVAL_BASE_GAS + maxGates * EVAL_GAS_PER_GATE).
    function revealEvalGas(uint256 caseCount, uint256 maxGates) public pure returns (uint256) {
        return caseCount * (EVAL_BASE_GAS + maxGates * EVAL_GAS_PER_GATE);
    }

    // ------------------------------------------------------------------ solve

    /// @notice Step 1, before tape-out: commit to a netlist without revealing it.
    /// @param commitment commitmentOf(bountyId, keccak256(netlist), msg.sender, salt).
    /// @param refBound The highest circuit id the netlist REFs (0 when it has none). Must exist now.
    function commit(uint256 bountyId, bytes32 commitment, uint64 refBound) external {
        Bounty storage b = _get(bountyId);
        if (b.paid || b.refunded || block.timestamp > b.deadline) revert Closed();
        if (msg.sender == b.poster) revert PosterCannotSolve();
        // Reverts "no circuit" when refBound has not been taped out yet.
        if (refBound != 0) circuits.circuitInfo(refBound);
        Commit storage c = commits[bountyId][msg.sender][commitment];
        if (c.blockNumber != 0) revert AlreadyCommitted();
        c.blockNumber = uint64(block.number);
        c.refBound = refBound;
        emit Committed(bountyId, msg.sender, commitment, refBound);
    }

    /// @notice The commitment a solver submits.
    function commitmentOf(uint256 bountyId, bytes32 netlistHash, address solver, bytes32 salt)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(bountyId, netlistHash, solver, salt));
    }

    /// @notice keccak256 of a taped-out circuit's netlist, as reveal computes it.
    function netlistHashOf(uint256 circuitId) external view returns (bytes32) {
        return keccak256(circuits.netlist(circuitId));
    }

    /// @notice Step 3 (at least one block after the commit, after tape-out): prove the circuit passes every
    ///         case and become the provisional winner, or replace one whose commit is later than yours.
    function reveal(uint256 bountyId, uint256 circuitId, bytes32 salt) external nonReentrant {
        Bounty storage b = _get(bountyId);
        if (b.paid || b.refunded) revert Closed();
        if (msg.sender == b.poster) revert PosterCannotSolve();
        address incumbent = b.winner;
        if (incumbent != address(0)) {
            if (block.timestamp > b.challengeEnds) revert Closed();
        } else if (block.timestamp > b.deadline) {
            revert Closed();
        }

        bytes memory nl = circuits.netlist(circuitId);
        Commit memory c = commits[bountyId][msg.sender][commitmentOf(bountyId, keccak256(nl), msg.sender, salt)];
        if (c.blockNumber == 0) revert NoCommit();
        if (block.number <= c.blockNumber) revert CommitTooFresh();
        if (incumbent != address(0) && c.blockNumber >= b.winnerCommitBlock) {
            revert NotEarlier(c.blockNumber, b.winnerCommitBlock);
        }
        if (circuits.ownerOf(circuitId) != msg.sender) revert NotCircuitOwner();
        (uint32 nIn, uint32 nOut, uint32 nState, uint32 gates) = circuits.circuitInfo(circuitId);
        if (nIn != b.nIn || nOut != b.nOut || nState != 0) revert ShapeMismatch();
        if (gates > b.maxGates) revert TooManyGates(gates, b.maxGates);
        _checkRefs(nl, c.refBound);

        uint256 n = b.inputs.length;
        for (uint256 i; i < n; ++i) {
            bytes memory out = circuits.eval(circuitId, b.inputs[i]);
            if (!_sameBits(out, b.expected[i], nOut)) revert WrongAnswer(i);
        }

        uint64 ends = uint64(block.timestamp) + CHALLENGE_WINDOW;
        b.winner = msg.sender;
        b.winningCircuit = circuitId;
        b.winnerCommitBlock = c.blockNumber;
        b.challengeEnds = ends;
        emit Revealed(bountyId, msg.sender, circuitId, c.blockNumber, ends, incumbent);
    }

    /// @notice Step 4: after the challenge window, credit the reward to the provisional winner. Anyone can call
    ///         it; the winner then withdraws with claim(to).
    function finalize(uint256 bountyId) external nonReentrant {
        Bounty storage b = _get(bountyId);
        if (b.paid || b.refunded) revert Closed();
        address winner = b.winner;
        if (winner == address(0)) revert NoWinner();
        if (block.timestamp <= b.challengeEnds) revert ChallengeOpen(b.challengeEnds);
        b.paid = true;
        uint256 reward = b.reward;
        claimable[winner] += reward;
        emit Solved(bountyId, winner, b.winningCircuit, reward);
    }

    /// @notice Poster only, after the deadline, if nobody revealed a valid solution. Credits the reward back to
    ///         the poster, who withdraws it with claim(to).
    function refund(uint256 bountyId) external nonReentrant {
        Bounty storage b = _get(bountyId);
        if (msg.sender != b.poster) revert NotPoster();
        if (block.timestamp <= b.deadline) revert NotClosed();
        if (b.paid || b.refunded || b.winner != address(0)) revert Closed();
        b.refunded = true;
        claimable[b.poster] += b.reward;
        emit Refunded(bountyId);
    }

    /// @notice Withdraw everything credited to the caller (rewards won and refunds) to `to`.
    function claim(address to) external nonReentrant returns (uint256 amount) {
        if (to == address(0)) revert ZeroAddress();
        amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        emit Claimed(msg.sender, to, amount);
        usdt.safeTransfer(to, amount);
    }

    // ------------------------------------------------------------------ views

    /// @dev `solved` is true once the reward is credited (finalize); before that `winner` is the provisional winner.
    function bounty(uint256 bountyId)
        external
        view
        returns (
            address poster,
            uint32 nIn,
            uint32 nOut,
            uint32 maxGates,
            uint256 reward,
            uint64 deadline,
            bool solved,
            address winner,
            uint256 winningCircuit,
            uint256 caseCount,
            string memory spec
        )
    {
        Bounty storage b = _get(bountyId);
        return (
            b.poster,
            b.nIn,
            b.nOut,
            b.maxGates,
            b.reward,
            b.deadline,
            b.paid,
            b.winner,
            b.winningCircuit,
            b.inputs.length,
            b.spec
        );
    }

    /// @notice The provisional winner's commit block and when its challenge window closes (0, 0 when none).
    function challenge(uint256 bountyId) external view returns (uint64 winnerCommitBlock, uint64 challengeEnds) {
        Bounty storage b = _get(bountyId);
        return (b.winnerCommitBlock, b.challengeEnds);
    }

    function status(uint256 bountyId) external view returns (Status) {
        Bounty storage b = _get(bountyId);
        if (b.paid) return Status.Paid;
        if (b.refunded) return Status.Refunded;
        if (b.winner != address(0)) return Status.Provisional;
        if (block.timestamp > b.deadline) return Status.Expired;
        return Status.Open;
    }

    function isRefunded(uint256 bountyId) external view returns (bool) {
        return _get(bountyId).refunded;
    }

    function caseAt(uint256 bountyId, uint256 i) external view returns (bytes memory input, bytes memory expected) {
        Bounty storage b = _get(bountyId);
        return (b.inputs[i], b.expected[i]);
    }

    function bountyCount() external view returns (uint256) {
        return _bounties.length;
    }

    /// @notice Dry run of a reveal's correctness check (ownership, commit, REFs and timing are not checked).
    /// @return ok True when the circuit has the right shape, fits maxGates, is combinational and passes every case.
    /// @return firstFailingCase type(uint256).max when ok; 0 when the shape or gate count is wrong or the circuit
    ///         cannot be read; otherwise the index of the first failing (or reverting) case.
    function check(uint256 bountyId, uint256 circuitId) external view returns (bool ok, uint256 firstFailingCase) {
        Bounty storage b = _get(bountyId);
        try circuits.circuitInfo(circuitId) returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gates) {
            if (nIn != b.nIn || nOut != b.nOut || nState != 0 || gates > b.maxGates) return (false, 0);
        } catch {
            return (false, 0);
        }
        uint32 bits = b.nOut;
        uint256 n = b.inputs.length;
        for (uint256 i; i < n; ++i) {
            try circuits.eval(circuitId, b.inputs[i]) returns (bytes memory out) {
                if (!_sameBits(out, b.expected[i], bits)) return (false, i);
            } catch {
                return (false, i);
            }
        }
        return (true, type(uint256).max);
    }

    // ------------------------------------------------------------------ internals

    /// @dev Walks the netlist (TAPEOUT.md 4.1: NAND `00 a:u24 b:u24`, LATCH `01 d:u24`,
    ///      REF `02 cpu:20B id:u64 nIns:u8 nOut:u8 ins:u24*nIns`) and checks every REF.
    function _checkRefs(bytes memory nl, uint64 refBound) internal view {
        uint256 len = nl.length;
        uint256 p;
        while (p < len) {
            uint8 op = uint8(nl[p]);
            if (op == 0) {
                p += 7;
            } else if (op == 1) {
                p += 4;
            } else if (op == 2) {
                if (p + 31 > len) revert BadNetlist();
                address cpu;
                uint256 id;
                assembly ("memory-safe") {
                    let w := add(add(nl, 0x20), p)
                    cpu := shr(96, mload(add(w, 1)))
                    id := shr(192, mload(add(w, 21)))
                }
                if (cpu != address(circuits)) revert ForeignRef(cpu);
                if (id > refBound) revert RefAfterCommit(id, refBound);
                p += 31 + 3 * uint256(uint8(nl[p + 29]));
            } else {
                revert BadNetlist();
            }
        }
        if (p != len) revert BadNetlist();
    }

    function _validateCases(uint32 nIn, uint32 nOut, bytes[] calldata inputs, bytes[] calldata expected)
        internal
        pure
    {
        uint256 inLen = (uint256(nIn) + 7) / 8;
        uint256 outLen = (uint256(nOut) + 7) / 8;
        for (uint256 i; i < inputs.length; ++i) {
            if (inputs[i].length != inLen || expected[i].length != outLen) revert BadCase(i);
            if (_highBits(inputs[i], nIn) || _highBits(expected[i], nOut)) revert BadCase(i);
        }
    }

    function _get(uint256 bountyId) internal view returns (Bounty storage) {
        if (bountyId >= _bounties.length) revert UnknownBounty();
        return _bounties[bountyId];
    }

    /// @dev True when `data` has any bit set at index >= `bits` (data.length == ceil(bits/8)).
    function _highBits(bytes calldata data, uint32 bits) internal pure returns (bool) {
        uint256 rem = bits % 8;
        if (rem == 0) return false;
        return (uint8(data[data.length - 1]) >> rem) != 0;
    }

    /// @dev Compares the first `bits` bits of `out` (missing bytes read as 0) with `expected`.
    function _sameBits(bytes memory out, bytes memory expected, uint32 bits) internal pure returns (bool) {
        uint256 full = bits / 8;
        uint256 rem = bits % 8;
        for (uint256 j; j < full; ++j) {
            uint8 o = j < out.length ? uint8(out[j]) : 0;
            if (o != uint8(expected[j])) return false;
        }
        if (rem != 0) {
            uint8 o = full < out.length ? uint8(out[full]) : 0;
            uint8 mask = uint8((1 << rem) - 1);
            if ((o & mask) != uint8(expected[full])) return false;
        }
        return true;
    }
}
