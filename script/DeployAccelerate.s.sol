// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {CerebrOracle} from "../src/oracle/CerebrOracle.sol";
import {ModelBounty} from "../src/bounty/ModelBounty.sol";
import {CerebrSubscriptions} from "../src/subs/CerebrSubscriptions.sol";
import {AgentLauncher} from "../src/launcher/AgentLauncher.sol";
import {GuardFactory} from "../src/guard/GuardFactory.sol";
import {MockUSDT} from "../test/accelerate/mocks/MockUSDT.sol";

/// @notice Deploys the Accelerate contracts (CerebrOracle, ModelBounty, CerebrSubscriptions, AgentLauncher,
///         GuardFactory) and creates the two subscription plans.
///         LOCAL mode (the default): refuses to run unless LOCAL_FORK=1 is set and the RPC is an anvil node, so it
///         cannot be pointed at mainnet by accident.
///         MAINNET mode: runs only when MAINNET_DEPLOY=1 AND CONFIRM_MAINNET="I understand this spends real OKB"
///         are both set. It then requires chain id 196, the real Cerebr processor and the real X Layer USDT (a mock
///         is never deployed), and an explicit TREASURY. Runbook: scripts/accelerate-mainnet.md.
/// @dev Env (defaults in brackets):
///        LOCAL_FORK=1          local mode (required unless MAINNET_DEPLOY=1)
///        MAINNET_DEPLOY=1      mainnet mode, together with CONFIRM_MAINNET (exact sentence above)
///        ACCEL_CIRCUITS        [Cerebr processor 0xB04E…93FF]; mainnet mode accepts only that address
///        ACCEL_USDT            [X Layer USDT 0x1E4a…D41d]; local mode: MOCK_USDT=1 (or no code at the address)
///                              deploys a 6-decimal MockUSDT with a public mint instead; mainnet mode accepts only
///                              the real USDT and refuses MOCK_USDT
///        TREASURY              local: [the deployer]; mainnet: required (protocol share and plan payee)
///      Local:
///        anvil --fork-url https://rpc.xlayer.tech --chain-id 196
///        LOCAL_FORK=1 forge script script/DeployAccelerate.s.sol --rpc-url http://127.0.0.1:8545 \
///          --broadcast --private-key <anvil test key 0>
///      Mainnet: see scripts/accelerate-mainnet.md (dry run first, then --broadcast with --ledger or --interactive).
///      Output lines "ACCEL_<NAME>=<value>" can be pasted into an env file for the app and services.
contract DeployAccelerate is Script {
    address internal constant CEREBR_CIRCUITS = 0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF;
    address internal constant XLAYER_USDT = 0x1E4a5963aBFD975d8c9021ce480b42188849D41d;
    uint16 internal constant PROTOCOL_BPS = 1000;
    uint64 internal constant MONTH = 30 days;

    struct Deployed {
        address usdt;
        address treasury;
        CerebrOracle oracle;
        ModelBounty bounty;
        CerebrSubscriptions subscriptions;
        AgentLauncher launcher;
        GuardFactory guardFactory;
        uint256 signalPlanId;
        uint256 keeperPlanId;
    }

    string internal constant CONFIRM = "I understand this spends real OKB";

    function run() external returns (Deployed memory d) {
        bool mainnet = vm.envOr("MAINNET_DEPLOY", uint256(0)) == 1;
        address circuits;
        address usdt;
        bool mock;
        if (mainnet) {
            require(
                vm.envOr("LOCAL_FORK", uint256(0)) != 1,
                "DeployAccelerate: set either LOCAL_FORK=1 or MAINNET_DEPLOY=1, not both"
            );
            require(
                keccak256(bytes(vm.envOr("CONFIRM_MAINNET", string("")))) == keccak256(bytes(CONFIRM)),
                "DeployAccelerate: mainnet mode needs CONFIRM_MAINNET=\"I understand this spends real OKB\""
            );
            require(block.chainid == 196, "DeployAccelerate: mainnet mode is for X Layer (chain id 196) only");
            require(vm.envOr("MOCK_USDT", uint256(0)) != 1, "DeployAccelerate: MOCK_USDT is not allowed on mainnet");
            circuits = vm.envOr("ACCEL_CIRCUITS", CEREBR_CIRCUITS);
            usdt = vm.envOr("ACCEL_USDT", XLAYER_USDT);
            require(circuits == CEREBR_CIRCUITS, "DeployAccelerate: mainnet mode uses the Cerebr processor only");
            require(usdt == XLAYER_USDT, "DeployAccelerate: mainnet mode uses the real X Layer USDT only");
            require(
                circuits.code.length != 0 && usdt.code.length != 0, "DeployAccelerate: circuits or USDT has no code"
            );
            require(vm.envOr("TREASURY", address(0)) != address(0), "DeployAccelerate: mainnet mode requires TREASURY");
            console2.log("DeployAccelerate: MAINNET mode (real USDT, real OKB gas)");
        } else {
            require(
                vm.envOr("LOCAL_FORK", uint256(0)) == 1,
                "DeployAccelerate: local forks only. Set LOCAL_FORK=1 and point --rpc-url at a local anvil fork."
            );
            // Second guard: the node must identify itself as anvil (a public X Layer RPC does not).
            bytes memory client = vm.rpc("web3_clientVersion", "[]");
            require(
                _startsWith(string(abi.decode(client, (string))), "anvil"), "DeployAccelerate: RPC is not an anvil node"
            );
            circuits = vm.envOr("ACCEL_CIRCUITS", CEREBR_CIRCUITS);
            require(circuits.code.length != 0, "DeployAccelerate: circuits has no code (start anvil with --fork-url)");
            usdt = vm.envOr("ACCEL_USDT", XLAYER_USDT);
            mock = vm.envOr("MOCK_USDT", uint256(0)) == 1 || usdt.code.length == 0;
        }

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        d.treasury = vm.envOr("TREASURY", deployer);
        if (mock) usdt = address(new MockUSDT());
        d.usdt = usdt;
        d.oracle = new CerebrOracle(circuits, usdt, d.treasury, PROTOCOL_BPS);
        d.bounty = new ModelBounty(circuits, usdt);
        d.subscriptions = new CerebrSubscriptions(usdt);
        d.launcher = new AgentLauncher(circuits);
        d.guardFactory = new GuardFactory(circuits);
        d.signalPlanId = d.subscriptions.createPlan(d.treasury, 5e6, MONTH, "Cerebr signal feed");
        d.keeperPlanId = d.subscriptions.createPlan(d.treasury, 10e6, MONTH, "Hosted keeper");
        vm.stopBroadcast();

        console2.log(string.concat("ACCEL_CHAIN_ID=", vm.toString(block.chainid)));
        console2.log(string.concat("ACCEL_CIRCUITS=", vm.toString(circuits)));
        console2.log(string.concat("ACCEL_USDT=", vm.toString(usdt)));
        console2.log(string.concat("ACCEL_USDT_IS_MOCK=", mock ? "1" : "0"));
        console2.log(string.concat("ACCEL_TREASURY=", vm.toString(d.treasury)));
        console2.log(string.concat("ACCEL_ORACLE=", vm.toString(address(d.oracle))));
        console2.log(string.concat("ACCEL_BOUNTY=", vm.toString(address(d.bounty))));
        console2.log(string.concat("ACCEL_SUBSCRIPTIONS=", vm.toString(address(d.subscriptions))));
        console2.log(string.concat("ACCEL_LAUNCHER=", vm.toString(address(d.launcher))));
        console2.log(string.concat("ACCEL_GUARD_FACTORY=", vm.toString(address(d.guardFactory))));
        console2.log(string.concat("ACCEL_SIGNAL_PLAN_ID=", vm.toString(d.signalPlanId)));
        console2.log(string.concat("ACCEL_KEEPER_PLAN_ID=", vm.toString(d.keeperPlanId)));
    }

    function _startsWith(string memory s, string memory prefix) internal pure returns (bool) {
        bytes memory a = bytes(s);
        bytes memory b = bytes(prefix);
        if (a.length < b.length) return false;
        for (uint256 i; i < b.length; ++i) {
            if (a[i] != b[i]) return false;
        }
        return true;
    }
}
