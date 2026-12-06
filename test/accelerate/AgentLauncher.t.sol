// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {AgentLauncher} from "../../src/launcher/AgentLauncher.sol";
import {PolicyAgent} from "../../src/launcher/PolicyAgent.sol";
import {MockCircuits} from "./mocks/MockCircuits.sol";

contract AgentLauncherTest is Test {
    MockCircuits circuits;
    AgentLauncher launcher;
    address alice = makeAddr("alice");
    address keeper = makeAddr("keeper");
    address eve = makeAddr("eve");
    uint256 andId;
    uint256 latchId;

    event Launched(address indexed agent, address indexed owner, uint256 indexed policyCircuit, string name);
    event Acted(uint256 indexed index, bytes inputs, bytes verdict);

    function setUp() public {
        circuits = new MockCircuits();
        launcher = new AgentLauncher(address(circuits));
        andId = circuits.add(makeAddr("creator"), 2, 1, 0, MockCircuits.Fn.And);
        latchId = circuits.add(makeAddr("creator"), 2, 1, 1, MockCircuits.Fn.And);
    }

    function _launch() internal returns (PolicyAgent a) {
        vm.prank(alice);
        a = PolicyAgent(launcher.launch(andId, keeper, "my agent"));
    }

    function test_launch_registers() public {
        vm.expectEmit(false, true, true, true);
        emit Launched(address(0), alice, andId, "my agent");
        PolicyAgent a = _launch();
        assertEq(launcher.agentCount(), 1);
        (address ag, address owner, uint256 pc, string memory name) = launcher.agentAt(0);
        assertEq(ag, address(a));
        assertEq(owner, alice);
        assertEq(pc, andId);
        assertEq(name, "my agent");
        address[] memory mine = launcher.agentsOf(alice);
        assertEq(mine.length, 1);
        assertEq(mine[0], address(a));
        assertEq(a.owner(), alice);
        assertEq(a.keeper(), keeper);
        assertEq(a.policyCircuit(), andId);
        assertEq(address(a.circuits()), address(circuits));
    }

    function test_launch_rejectsLatchAndUnknown() public {
        vm.expectRevert(PolicyAgent.NotEvaluable.selector);
        launcher.launch(latchId, keeper, "x");
        vm.expectRevert(bytes("no circuit"));
        launcher.launch(42, keeper, "x");
    }

    function test_act_recordsDecisions() public {
        PolicyAgent a = _launch();
        vm.warp(1_800_000_123);
        vm.roll(777);
        vm.expectEmit(true, false, false, true);
        emit Acted(0, hex"03", hex"01");
        vm.prank(keeper);
        assertEq(a.act(hex"03"), hex"01");
        vm.prank(alice);
        assertEq(a.act(hex"01"), hex"00");
        assertEq(a.decisions(), 2);
        (uint64 ts, uint64 bn, bytes memory ins, bytes memory v) = a.decisionAt(0);
        assertEq(ts, 1_800_000_123);
        assertEq(bn, 777);
        assertEq(ins, hex"03");
        assertEq(v, hex"01");
    }

    function test_accessControl() public {
        PolicyAgent a = _launch();
        vm.expectRevert(PolicyAgent.NotAuthorized.selector);
        vm.prank(eve);
        a.act(hex"03");
        vm.expectRevert(PolicyAgent.NotAuthorized.selector);
        vm.prank(keeper);
        a.setKeeper(eve);
        vm.prank(alice);
        a.setKeeper(eve);
        assertEq(a.keeper(), eve);
        vm.prank(eve);
        a.act(hex"03");
        vm.expectRevert(PolicyAgent.NotAuthorized.selector);
        vm.prank(keeper);
        a.act(hex"03");
    }

    function test_act_evalRevertPropagates() public {
        PolicyAgent a = _launch();
        circuits.setFn(andId, MockCircuits.Fn.Revert);
        vm.expectRevert(bytes("broken"));
        vm.prank(alice);
        a.act(hex"03");
        assertEq(a.decisions(), 0);
    }
}
