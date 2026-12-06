// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Forwards arbitrary calls, so a ReentrantToken can re-enter a contract as this address.
contract Attacker {
    function exec(address to, bytes calldata data) external returns (bool ok, bytes memory ret) {
        (ok, ret) = to.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }

    /// @dev Called by the token mid-transfer; tries the stored call again and records the result.
    bytes public again;
    address public againTo;
    bool public againOk;
    bytes public againRet;

    function setAgain(address to, bytes calldata data) external {
        againTo = to;
        again = data;
    }

    function reenter() external {
        (againOk, againRet) = againTo.call(again);
    }
}
