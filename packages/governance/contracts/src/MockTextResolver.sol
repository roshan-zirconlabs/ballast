// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice TEST/DEMO ONLY. A stand-in for the ENSv2 PermissionedResolver that models the one
/// behaviour the gate relies on: `setText` is allowed only for an account granted that exact key
/// (per-key resource, like `grantSetterRoles`) or for the admin. Used by Foundry tests and by the
/// local Sepolia-fork run when no real ENS parent is configured. Never presented as ENS.
contract MockTextResolver {
    address public immutable admin;
    mapping(bytes32 => mapping(address => bool)) public canSetKey; // keccak(key) => account => allowed
    mapping(bytes32 => mapping(string => string)) internal _texts; // keccak(dnsName) => key => value

    event TextChanged(bytes name, string key, string value);

    error Unauthorized(address caller, string key);

    constructor() {
        admin = msg.sender;
    }

    function grantTextKey(string calldata key, address account) external {
        if (msg.sender != admin) revert Unauthorized(msg.sender, key);
        canSetKey[keccak256(bytes(key))][account] = true;
    }

    function setText(bytes calldata name, string calldata key, string calldata value) external {
        if (msg.sender != admin && !canSetKey[keccak256(bytes(key))][msg.sender]) {
            revert Unauthorized(msg.sender, key);
        }
        _texts[keccak256(name)][key] = value;
        emit TextChanged(name, key, value);
    }

    function text(bytes calldata name, string calldata key) external view returns (string memory) {
        return _texts[keccak256(name)][key];
    }
}
