// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {BallastPolicyGate} from "../src/BallastPolicyGate.sol";
import {MockTextResolver} from "../src/MockTextResolver.sol";

/// Minimal cheatcode interface (avoids vendoring forge-std).
interface Vm {
    function prank(address) external;
    function expectRevert(bytes calldata) external;
}

contract BallastPolicyGateTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    // DNS-encoded names
    bytes constant PARENT = hex"0762616c6c61737403657468" hex"00"; // ballast.eth
    bytes constant PLANNER = hex"07706c616e6e6572" hex"0762616c6c61737403657468" hex"00"; // planner.ballast.eth
    bytes constant OTHER = hex"07706c616e6e6572" hex"056f7468657203657468" hex"00"; // planner.other.eth
    bytes constant DEEP = hex"0161" hex"07706c616e6e6572" hex"0762616c6c61737403657468" hex"00"; // a.planner.ballast.eth

    address constant ACCOUNT = address(0xA11CE);
    MockTextResolver resolver;
    BallastPolicyGate gate;

    function setUp() public {
        resolver = new MockTextResolver();
        gate = new BallastPolicyGate(ACCOUNT, address(resolver), PARENT);
        resolver.grantTextKey("ballast.status", address(gate));
        resolver.grantTextKey("ballast.maxUsdPerPlan", address(gate));
        resolver.grantTextKey("ballast.updatedAt", address(gate));
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }

    function test_revoke_writesRevokedAndTimestamp() public {
        vm.prank(ACCOUNT);
        gate.revokeAgent(PLANNER, "2026-12-04T10:00:00Z");
        require(_eq(resolver.text(PLANNER, "ballast.status"), "revoked"), "status");
        require(_eq(resolver.text(PLANNER, "ballast.updatedAt"), "2026-12-04T10:00:00Z"), "updatedAt");
    }

    function test_setPolicy_writesAllThree() public {
        vm.prank(ACCOUNT);
        gate.setPolicy(PLANNER, true, 5000, "t1");
        require(_eq(resolver.text(PLANNER, "ballast.status"), "active"), "status");
        require(_eq(resolver.text(PLANNER, "ballast.maxUsdPerPlan"), "5000"), "max");
        vm.prank(ACCOUNT);
        gate.setPolicy(PLANNER, false, 0, "t2");
        require(_eq(resolver.text(PLANNER, "ballast.status"), "revoked"), "status2");
        require(_eq(resolver.text(PLANNER, "ballast.maxUsdPerPlan"), "0"), "max2");
    }

    function test_onlyAccount() public {
        vm.expectRevert(abi.encodeWithSelector(BallastPolicyGate.NotAccount.selector, address(this)));
        gate.revokeAgent(PLANNER, "t");
        vm.prank(address(0xBAD));
        vm.expectRevert(abi.encodeWithSelector(BallastPolicyGate.NotAccount.selector, address(0xBAD)));
        gate.setPolicy(PLANNER, true, 1, "t");
    }

    function test_rejectsNamesOutsideParent() public {
        vm.prank(ACCOUNT);
        vm.expectRevert(abi.encodeWithSelector(BallastPolicyGate.NameOutsideParent.selector, OTHER));
        gate.revokeAgent(OTHER, "t");
        vm.prank(ACCOUNT);
        vm.expectRevert(abi.encodeWithSelector(BallastPolicyGate.NameOutsideParent.selector, DEEP));
        gate.setPolicy(DEEP, true, 1, "t");
        vm.prank(ACCOUNT);
        vm.expectRevert(abi.encodeWithSelector(BallastPolicyGate.NameOutsideParent.selector, PARENT));
        gate.revokeAgent(PARENT, "t");
    }

    function test_rejectsEmptyUpdatedAt() public {
        vm.prank(ACCOUNT);
        vm.expectRevert(abi.encodeWithSelector(BallastPolicyGate.InvalidUpdatedAt.selector));
        gate.revokeAgent(PLANNER, "");
    }

    function test_gateCannotWriteOtherKeys() public {
        // The resolver, not the gate, is the last line: the gate holds only three keys.
        vm.prank(address(gate));
        vm.expectRevert(abi.encodeWithSelector(MockTextResolver.Unauthorized.selector, address(gate), "ballast.role"));
        resolver.setText(PLANNER, "ballast.role", "planner");
    }

    function test_selectorsDiffer() public pure {
        require(BallastPolicyGate.revokeAgent.selector != BallastPolicyGate.setPolicy.selector, "selectors");
    }

    function testFuzz_toString(uint64 v) public {
        vm.prank(ACCOUNT);
        gate.setPolicy(PLANNER, true, v, "t");
        bytes memory s = bytes(resolver.text(PLANNER, "ballast.maxUsdPerPlan"));
        uint256 parsed;
        for (uint256 i = 0; i < s.length; i++) parsed = parsed * 10 + (uint8(s[i]) - 48);
        require(parsed == v, "roundtrip");
    }
}
