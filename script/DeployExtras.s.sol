// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ArenaBounty} from "../src/arena/ArenaBounty.sol";
import {RoyaltySplitterFactory} from "../src/royalty/RoyaltySplitterFactory.sol";
import {IRoyaltyOracle} from "../src/royalty/RoyaltySplitter.sol";
import {MockUSDT} from "../test/accelerate/mocks/MockUSDT.sol";

/// @notice Deploys the two extras: ArenaBounty ("Beat the Bot" USDT prize on the NeuralArena) and
///         RoyaltySplitterFactory (the neuron royalty tree on top of an existing CerebrOracle). Funding the bounty
///         is a separate, disclosed step (`approve` + `fund(amount)` from the team wallet); this script never funds.
///         LOCAL mode (the default): refuses to run unless LOCAL_FORK=1 is set and the RPC is an anvil node.
///         MAINNET mode: runs only when MAINNET_DEPLOY=1 AND CONFIRM_MAINNET="I understand this spends real OKB"
///         are both set; it then requires chain id 196, the real NeuralArena, the real X Layer USDT and an ORACLE
///         that is a CerebrOracle on the real Cerebr processor and USDT.
/// @dev Env (defaults in brackets):
///        LOCAL_FORK=1               local mode (required unless MAINNET_DEPLOY=1)
///        MAINNET_DEPLOY=1           mainnet mode, together with CONFIRM_MAINNET (exact sentence above)
///        ACCEL_ARENA                [NeuralArena 0xD984…62BD]; mainnet mode accepts only that address
///        ACCEL_USDT                 [X Layer USDT 0x1E4a…D41d]; local mode: MOCK_USDT=1 (or no code at the address)
///                                   deploys a 6-decimal MockUSDT instead; mainnet mode accepts only the real USDT
///        FIRST_ELIGIBLE_GAME_ID     [0 = the arena's next game]; must be above every game already started
///        EXPIRES_AT                 [now + 30 days] unix seconds: claim deadline, then funders can withdraw
///        ORACLE                     required for the factory (the CerebrOracle from DeployAccelerate)
///        SKIP_BOUNTY=1 / SKIP_ROYALTY=1  deploy only the other contract (SKIP_ROYALTY makes ORACLE optional)
///      Local:
///        anvil --fork-url https://rpc.xlayer.tech --chain-id 196 --port 8547
///        LOCAL_FORK=1 ORACLE=<local oracle> forge script script/DeployExtras.s.sol \
///          --rpc-url http://127.0.0.1:8547 --broadcast --private-key <anvil test key 0>
///      Mainnet: dry run first (no --broadcast), then --broadcast with --ledger or --interactive, signed only by
///      the deployment wallet's owner. Output lines "ACCEL_<NAME>=<value>" go into the app and services env
///      (VITE_ARENA_BOUNTY_196, VITE_ROYALTY_FACTORY_196).
contract DeployExtras is Script {
    address internal constant CEREBR_CIRCUITS = 0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF;
    address internal constant NEURAL_ARENA = 0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD;
    address internal constant XLAYER_USDT = 0x1E4a5963aBFD975d8c9021ce480b42188849D41d;
    string internal constant CONFIRM = "I understand this spends real OKB";

    struct Deployed {
        address usdt;
        ArenaBounty arenaBounty;
        RoyaltySplitterFactory royaltyFactory;
    }

    function run() external returns (Deployed memory d) {
        bool mainnet = vm.envOr("MAINNET_DEPLOY", uint256(0)) == 1;
        bool skipBounty = vm.envOr("SKIP_BOUNTY", uint256(0)) == 1;
        bool skipRoyalty = vm.envOr("SKIP_ROYALTY", uint256(0)) == 1;
        require(!(skipBounty && skipRoyalty), "DeployExtras: nothing to deploy");
        address arena = vm.envOr("ACCEL_ARENA", NEURAL_ARENA);
        address usdt = vm.envOr("ACCEL_USDT", XLAYER_USDT);
        address oracle = vm.envOr("ORACLE", address(0));
        bool mock;

        if (mainnet) {
            require(
                vm.envOr("LOCAL_FORK", uint256(0)) != 1,
                "DeployExtras: set either LOCAL_FORK=1 or MAINNET_DEPLOY=1, not both"
            );
            require(
                keccak256(bytes(vm.envOr("CONFIRM_MAINNET", string("")))) == keccak256(bytes(CONFIRM)),
                "DeployExtras: mainnet mode needs CONFIRM_MAINNET=\"I understand this spends real OKB\""
            );
            require(block.chainid == 196, "DeployExtras: mainnet mode is for X Layer (chain id 196) only");
            require(vm.envOr("MOCK_USDT", uint256(0)) != 1, "DeployExtras: MOCK_USDT is not allowed on mainnet");
            require(arena == NEURAL_ARENA, "DeployExtras: mainnet mode uses the real NeuralArena only");
            require(usdt == XLAYER_USDT, "DeployExtras: mainnet mode uses the real X Layer USDT only");
            console2.log("DeployExtras: MAINNET mode (real OKB gas)");
        } else {
            require(
                vm.envOr("LOCAL_FORK", uint256(0)) == 1,
                "DeployExtras: local forks only. Set LOCAL_FORK=1 and point --rpc-url at a local anvil fork."
            );
            bytes memory client = vm.rpc("web3_clientVersion", "[]");
            require(
                _startsWith(string(abi.decode(client, (string))), "anvil"), "DeployExtras: RPC is not an anvil node"
            );
            mock = vm.envOr("MOCK_USDT", uint256(0)) == 1 || usdt.code.length == 0;
        }
        if (!skipBounty) {
            require(arena.code.length != 0, "DeployExtras: arena has no code (start anvil with --fork-url)");
        }
        if (!skipRoyalty) {
            require(
                oracle != address(0) && oracle.code.length != 0, "DeployExtras: ORACLE (a CerebrOracle) is required"
            );
            if (mainnet) {
                require(
                    address(IRoyaltyOracle(oracle).circuits()) == CEREBR_CIRCUITS,
                    "DeployExtras: ORACLE is not on the Cerebr processor"
                );
                require(address(IRoyaltyOracle(oracle).usdt()) == XLAYER_USDT, "DeployExtras: ORACLE does not use USDT");
            }
        }
        uint256 firstEligible = vm.envOr("FIRST_ELIGIBLE_GAME_ID", uint256(0));
        uint256 expiresAt = vm.envOr("EXPIRES_AT", block.timestamp + 30 days);
        require(expiresAt > block.timestamp && expiresAt <= type(uint64).max, "DeployExtras: bad EXPIRES_AT");

        vm.startBroadcast();
        if (!skipBounty && mock) usdt = address(new MockUSDT());
        d.usdt = usdt;
        // forge-lint: disable-next-line(unsafe-typecast)
        if (!skipBounty) d.arenaBounty = new ArenaBounty(arena, usdt, firstEligible, uint64(expiresAt));
        if (!skipRoyalty) d.royaltyFactory = new RoyaltySplitterFactory(oracle);
        vm.stopBroadcast();

        console2.log(string.concat("ACCEL_CHAIN_ID=", vm.toString(block.chainid)));
        if (!skipBounty) {
            console2.log(string.concat("ACCEL_ARENA=", vm.toString(arena)));
            console2.log(string.concat("ACCEL_BOUNTY_USDT=", vm.toString(usdt)));
            console2.log(string.concat("ACCEL_BOUNTY_USDT_IS_MOCK=", mock ? "1" : "0"));
            console2.log(string.concat("ACCEL_ARENA_BOUNTY=", vm.toString(address(d.arenaBounty))));
            console2.log(
                string.concat("ACCEL_ARENA_BOUNTY_FIRST_GAME=", vm.toString(d.arenaBounty.firstEligibleGameId()))
            );
            console2.log(string.concat("ACCEL_ARENA_BOUNTY_EXPIRES_AT=", vm.toString(expiresAt)));
        }
        if (!skipRoyalty) {
            console2.log(string.concat("ACCEL_ORACLE=", vm.toString(oracle)));
            console2.log(string.concat("ACCEL_ROYALTY_FACTORY=", vm.toString(address(d.royaltyFactory))));
        }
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
