// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice The one ENSv2 PermissionedResolver setter the gate uses.
/// Signature from ensdomains/contracts-v2 @ 07e55a0, contracts/src/resolver/PermissionedResolver.sol:
/// `setText(bytes name, string key, string value)`, where `name` is DNS-encoded.
interface ITextSetter {
    function setText(bytes calldata name, string calldata key, string calldata value) external;
}

/// @title BallastPolicyGate
/// @notice Splits "write an ENS text record" into two functions with different selectors, so a
/// Bloxchain governed Account can govern them differently. Bloxchain's guard checks only
/// (target, selector) and never reads calldata, so `setText(name, "ballast.status", "revoked")` and
/// `setText(name, "ballast.maxUsdPerPlan", "1000000")` would look identical to it. Here:
///
///   - `revokeAgent`  can only ever make a policy MORE restrictive (status -> revoked). The Account
///                    lets the fleet agent run it instantly (meta request-and-approve).
///   - `setPolicy`    can raise limits or reinstate an agent. The Account only lets the fleet agent
///                    REQUEST it (time-locked); the human owner must approve or cancel.
///
/// The gate holds no other power: the ENS manager grants it ROLE_SET_TEXT for exactly the
/// `ballast.status`, `ballast.maxUsdPerPlan` and `ballast.updatedAt` keys (per-key resources,
/// `grantSetterRoles`), and only the governed Account may call it.
contract BallastPolicyGate {
    string public constant KEY_STATUS = "ballast.status";
    string public constant KEY_MAX_USD = "ballast.maxUsdPerPlan";
    string public constant KEY_UPDATED_AT = "ballast.updatedAt";

    /// @notice The Bloxchain governed Account (a BasicAccount clone). The only allowed caller.
    address public immutable account;
    /// @notice The ENS PermissionedResolver set on the parent name.
    ITextSetter public immutable resolver;
    /// @notice DNS-encoded parent name, e.g. hex"07 62616c6c617374 03 657468 00" for ballast.eth.
    bytes public parentDns;

    event AgentRevoked(bytes name, string updatedAt);
    event PolicySet(bytes name, bool active, uint256 maxUsdPerPlan, string updatedAt);

    error NotAccount(address caller);
    error NameOutsideParent(bytes name);
    error InvalidUpdatedAt();
    error InvalidParent();

    constructor(address account_, address resolver_, bytes memory parentDns_) {
        if (account_ == address(0) || resolver_ == address(0)) revert InvalidParent();
        // Must be a well-formed DNS name ending in the root label (0x00) and not the root itself.
        if (parentDns_.length < 3 || parentDns_[parentDns_.length - 1] != 0x00) revert InvalidParent();
        account = account_;
        resolver = ITextSetter(resolver_);
        parentDns = parentDns_;
    }

    modifier onlyAccount() {
        if (msg.sender != account) revert NotAccount(msg.sender);
        _;
    }

    /// @notice Fire an agent. Monotonic: the only value it can write to `ballast.status` is "revoked".
    function revokeAgent(bytes calldata name, string calldata updatedAt) external onlyAccount {
        _checkName(name);
        _checkUpdatedAt(updatedAt);
        resolver.setText(name, KEY_STATUS, "revoked");
        resolver.setText(name, KEY_UPDATED_AT, updatedAt);
        emit AgentRevoked(name, updatedAt);
    }

    /// @notice Set an agent's full policy (status and spend limit). Governed as a reviewed change.
    function setPolicy(bytes calldata name, bool active, uint256 maxUsdPerPlan, string calldata updatedAt)
        external
        onlyAccount
    {
        _checkName(name);
        _checkUpdatedAt(updatedAt);
        resolver.setText(name, KEY_STATUS, active ? "active" : "revoked");
        resolver.setText(name, KEY_MAX_USD, _toString(maxUsdPerPlan));
        resolver.setText(name, KEY_UPDATED_AT, updatedAt);
        emit PolicySet(name, active, maxUsdPerPlan, updatedAt);
    }

    /// @dev `name` must be exactly one label directly under the parent: <len><label><parentDns>.
    function _checkName(bytes calldata name) internal view {
        bytes memory parent = parentDns;
        if (name.length < 2) revert NameOutsideParent(name);
        uint256 labelLen = uint8(name[0]);
        if (labelLen == 0 || name.length != 1 + labelLen + parent.length) revert NameOutsideParent(name);
        for (uint256 i = 0; i < parent.length; i++) {
            if (name[1 + labelLen + i] != parent[i]) revert NameOutsideParent(name);
        }
    }

    function _checkUpdatedAt(string calldata updatedAt) internal pure {
        uint256 n = bytes(updatedAt).length;
        if (n == 0 || n > 64) revert InvalidUpdatedAt();
    }

    function _toString(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 digits;
        for (uint256 t = v; t != 0; t /= 10) digits++;
        bytes memory buf = new bytes(digits);
        while (v != 0) {
            digits--;
            buf[digits] = bytes1(uint8(48 + (v % 10)));
            v /= 10;
        }
        return string(buf);
    }
}
