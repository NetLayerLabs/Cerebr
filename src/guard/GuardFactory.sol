// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {GuardedWallet} from "./GuardedWallet.sol";

/// @title GuardFactory
/// @notice Deploys GuardedWallets owned by the caller and indexes them by owner.
/// @dev Permissionless, no fees, no admin.
contract GuardFactory {
    address public immutable circuits;
    mapping(address owner => address[]) internal _wallets;

    event Created(address indexed wallet, address indexed owner, address indexed operator);

    error ZeroAddress();

    constructor(address circuits_) {
        if (circuits_ == address(0)) revert ZeroAddress();
        circuits = circuits_;
    }

    /// @notice Deploy a wallet with its first capped token (more tokens: GuardedWallet.setCaps).
    function create(address operator, uint256 policyCircuit, address token, uint256 perTxCap, uint256 dailyCap)
        external
        returns (address wallet)
    {
        wallet = address(new GuardedWallet(circuits, msg.sender, operator, policyCircuit, token, perTxCap, dailyCap));
        _wallets[msg.sender].push(wallet);
        emit Created(wallet, msg.sender, operator);
    }

    function walletsOf(address owner) external view returns (address[] memory) {
        return _wallets[owner];
    }
}
