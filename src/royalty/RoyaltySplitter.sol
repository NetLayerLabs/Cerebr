// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {ICerebrCircuits} from "../oracle/ICerebrCircuits.sol";

/// @notice The CerebrOracle functions a splitter uses (src/oracle/CerebrOracle.sol, unchanged).
interface IRoyaltyOracle {
    function circuits() external view returns (ICerebrCircuits);
    function usdt() external view returns (IERC20);
    function setPrice(uint256 circuitId, uint256 price) external;
    function earnings(address who) external view returns (uint256);
    function claim() external;
}

/// @title RoyaltySplitter
/// @notice The neuron royalty tree, built on top of CerebrOracle without changing it. A model's owner creates a
///         splitter (through RoyaltySplitterFactory) and transfers the circuit NFT to it. The splitter is then the
///         circuit's owner, so the oracle credits the creator share of every paid `ask` to the splitter.
///         `distribute()` claims those earnings (plus any USDT sent here, such as royalties pushed from a
///         downstream splitter) and shares `royaltyBps` of them equally among the circuits this model REFs
///         ("upstream"), credited to whoever owns each upstream circuit at that moment. The rest goes to the
///         manager. Everyone withdraws by pull (`withdraw`, or `release(account)` which anyone may call to push an
///         account's balance to that account; a downstream splitter is paid that way, and its own `distribute`
///         then passes a share further up the tree).
/// @dev The upstream list is fixed at creation: every distinct circuit id on the same circuits contract that the
///      netlist REFs (TAPEOUT.md 4.1). REFs to other CPUs are ignored. The netlist of a taped-out circuit never
///      changes, so the list cannot go stale. The manager can set the oracle price through the splitter and take
///      the NFT back at any time; earnings the oracle credited while the splitter owned the circuit stay keyed to
///      the splitter and are still shared by `distribute()` afterwards. No admin; royaltyBps is immutable.
contract RoyaltySplitter is ReentrancyGuard, IERC721Receiver {
    using SafeERC20 for IERC20;

    uint16 public constant MAX_ROYALTY_BPS = 5000;
    uint16 internal constant BPS = 10_000;
    /// @notice Most distinct upstream circuits a splitter accepts (bounds the gas of `distribute`).
    uint256 public constant MAX_UPSTREAM = 32;

    ICerebrCircuits public immutable circuits;
    IRoyaltyOracle public immutable oracle;
    IERC20 public immutable usdt;
    uint256 public immutable circuitId;
    address public immutable manager;
    uint16 public immutable royaltyBps;

    uint256[] internal _upstream;
    /// @notice USDT credited to each account and not yet withdrawn.
    mapping(address account => uint256) public owed;
    /// @notice Sum of `owed` (USDT held here that is already credited).
    uint256 public totalOwed;
    /// @notice Lifetime totals, for dashboards.
    uint256 public totalDistributed;
    uint256 public totalRoyalties;

    event Distributed(uint256 amount, uint256 royalties, uint256 toManager);
    event RoyaltyCredited(uint256 indexed upstreamId, address indexed owner, uint256 amount);
    event Released(address indexed account, uint256 amount);
    event PriceForwarded(uint256 price);
    event CircuitWithdrawn(address indexed to, uint256 indexed circuitId);

    error ZeroAddress();
    error BpsTooHigh();
    error BadNetlist();
    error TooManyUpstream();
    error NotManager();
    error NothingOwed();
    error WrongToken();

    modifier onlyManager() {
        if (msg.sender != manager) revert NotManager();
        _;
    }

    constructor(address oracle_, uint256 circuitId_, address manager_, uint16 royaltyBps_) {
        if (oracle_ == address(0) || manager_ == address(0)) revert ZeroAddress();
        if (royaltyBps_ > MAX_ROYALTY_BPS) revert BpsTooHigh();
        oracle = IRoyaltyOracle(oracle_);
        ICerebrCircuits c = IRoyaltyOracle(oracle_).circuits();
        circuits = c;
        usdt = IRoyaltyOracle(oracle_).usdt();
        circuitId = circuitId_;
        manager = manager_;
        royaltyBps = royaltyBps_;
        _parseUpstream(c.netlist(circuitId_), address(c));
    }

    // ------------------------------------------------------------------ views

    /// @notice Distinct circuit ids (same CPU) this model REFs; they share `royaltyBps` of every distribution.
    function upstream() external view returns (uint256[] memory) {
        return _upstream;
    }

    /// @notice USDT waiting to be distributed: unclaimed oracle earnings plus uncredited USDT held here.
    function pending() external view returns (uint256) {
        return oracle.earnings(address(this)) + usdt.balanceOf(address(this)) - totalOwed;
    }

    /// @notice How `amount` would split now: per upstream circuit, total royalties, and the manager's part.
    function preview(uint256 amount) public view returns (uint256 each, uint256 royalties, uint256 toManager) {
        uint256 n = _upstream.length;
        if (n != 0) {
            each = (amount * royaltyBps) / BPS / n;
            royalties = each * n;
        }
        toManager = amount - royalties;
    }

    // ------------------------------------------------------------------ distribution

    /// @notice Claim the oracle earnings and credit every uncredited USDT held here. Callable by anyone.
    /// @return amount The USDT credited by this call (0 when there was nothing new).
    function distribute() external nonReentrant returns (uint256 amount) {
        if (oracle.earnings(address(this)) != 0) oracle.claim();
        amount = usdt.balanceOf(address(this)) - totalOwed;
        if (amount == 0) return 0;
        (uint256 each, uint256 royalties, uint256 toManager) = preview(amount);
        if (each != 0) {
            uint256 n = _upstream.length;
            for (uint256 i; i < n; ++i) {
                uint256 id = _upstream[i];
                address to = _ownerOf(id);
                if (to == address(0) || to == address(this)) {
                    // Unreadable owner, or a stray upstream NFT parked here: the share goes to the manager.
                    toManager += each;
                    royalties -= each;
                } else {
                    owed[to] += each;
                    emit RoyaltyCredited(id, to, each);
                }
            }
        }
        owed[manager] += toManager;
        totalOwed += amount;
        totalDistributed += amount;
        totalRoyalties += royalties;
        emit Distributed(amount, royalties, toManager);
    }

    /// @notice Withdraw everything credited to the caller.
    function withdraw() external {
        release(msg.sender);
    }

    /// @notice Pay `account` everything credited to it. Anyone may call it (the USDT only ever goes to `account`).
    function release(address account) public nonReentrant {
        uint256 amount = owed[account];
        if (amount == 0) revert NothingOwed();
        owed[account] = 0;
        totalOwed -= amount;
        emit Released(account, amount);
        usdt.safeTransfer(account, amount);
    }

    // ------------------------------------------------------------------ manager

    /// @notice Set the oracle price of this circuit (forwards to CerebrOracle.setPrice; the splitter is the owner).
    function setPrice(uint256 price) external onlyManager {
        oracle.setPrice(circuitId, price);
        emit PriceForwarded(price);
    }

    /// @notice Take the circuit NFT back to `to` (usually the manager itself). A plain transferFrom, so a manager
    ///         that is a contract without onERC721Received (a multisig, a smart account) can never lock it here.
    function withdrawCircuit(address to) external onlyManager nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        emit CircuitWithdrawn(to, circuitId);
        IERC721(address(circuits)).transferFrom(address(this), to, circuitId);
    }

    /// @notice Return another circuit NFT that was sent here with a plain transferFrom.
    function rescueCircuit(uint256 id) external onlyManager nonReentrant {
        if (id == circuitId) revert WrongToken();
        IERC721(address(circuits)).transferFrom(address(this), manager, id);
    }

    /// @notice Accepts safe transfers of its own circuit only.
    function onERC721Received(address, address, uint256 tokenId, bytes calldata) external view returns (bytes4) {
        if (msg.sender != address(circuits) || tokenId != circuitId) revert WrongToken();
        return IERC721Receiver.onERC721Received.selector;
    }

    // ------------------------------------------------------------------ internals

    function _ownerOf(uint256 id) internal view returns (address) {
        try circuits.ownerOf(id) returns (address o) {
            return o;
        } catch {
            return address(0);
        }
    }

    /// @dev Walks the netlist (NAND `00 a:u24 b:u24`, LATCH `01 d:u24`,
    ///      REF `02 cpu:20B id:u64 nIns:u8 nOut:u8 ins:u24*nIns`) and records each distinct same-CPU REF id.
    function _parseUpstream(bytes memory nl, address cpuSelf) internal {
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
                if (cpu == cpuSelf && id != circuitId && !_known(id)) {
                    if (_upstream.length == MAX_UPSTREAM) revert TooManyUpstream();
                    _upstream.push(id);
                }
                p += 31 + 3 * uint256(uint8(nl[p + 29]));
            } else {
                revert BadNetlist();
            }
        }
        if (p != len) revert BadNetlist();
    }

    function _known(uint256 id) internal view returns (bool) {
        uint256 n = _upstream.length;
        for (uint256 i; i < n; ++i) {
            if (_upstream[i] == id) return true;
        }
        return false;
    }
}
