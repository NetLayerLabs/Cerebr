// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ArenaBounty} from "../../src/arena/ArenaBounty.sol";
import {INeuralArena} from "../../src/arena/INeuralArena.sol";
import {CerebrOracle} from "../../src/oracle/CerebrOracle.sol";
import {ICerebrCircuits} from "../../src/oracle/ICerebrCircuits.sol";
import {RoyaltySplitter} from "../../src/royalty/RoyaltySplitter.sol";
import {RoyaltySplitterFactory} from "../../src/royalty/RoyaltySplitterFactory.sol";
import {MockUSDT} from "../accelerate/mocks/MockUSDT.sol";

interface IArenaLive is INeuralArena {
    function gameCount() external view returns (uint256);
}

/// @notice Fork tests of ArenaBounty and the royalty splitter against the real NeuralArena and Cerebr processor
///         on X Layer (a local fork; nothing is broadcast). Skipped unless FORK_XLAYER=1.
///         RPC: FORK_RPC (default https://rpc.xlayer.tech).
///           FORK_XLAYER=1 forge test --match-path 'test/standout/Standout.fork.t.sol' -vv
contract StandoutForkTest is Test {
    ICerebrCircuits constant CEREBR = ICerebrCircuits(0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF);
    IArenaLive constant ARENA = IArenaLive(0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD);
    /// @dev NeuralArena storage: `_games` is the mapping at slot 4 (forge inspect NeuralArena storageLayout).
    uint256 constant GAMES_SLOT = 4;

    bool live;
    MockUSDT usdt;
    address treasury = makeAddr("treasury");
    address alice = makeAddr("alice");
    address caller = makeAddr("caller");

    function setUp() public {
        if (!vm.envOr("FORK_XLAYER", false)) return;
        vm.createSelectFork(vm.envOr("FORK_RPC", string("https://rpc.xlayer.tech")));
        require(block.chainid == 196, "not X Layer");
        live = true;
        usdt = new MockUSDT();
    }

    modifier onlyFork() {
        if (!live) {
            vm.skip(true);
            return;
        }
        _;
    }

    // ------------------------------------------------------------------ ArenaBounty

    function test_fork_realGameLayout() public onlyFork {
        uint256 count = ARENA.gameCount();
        assertGt(count, 0);
        INeuralArena.Stats memory st = ARENA.stats();
        assertEq(st.games, count);
        uint256 finished;
        for (uint256 g = 1; g <= count; ++g) {
            INeuralArena.Game memory gm = ARENA.gameState(g);
            assertTrue(gm.player != address(0));
            assertTrue(gm.status != INeuralArena.Status.None);
            if (gm.status != INeuralArena.Status.Active) ++finished;
            // The raw storage word agrees with the decoded struct (player | human | bot | moves | status).
            uint256 word = uint256(vm.load(address(ARENA), keccak256(abi.encode(g, GAMES_SLOT))));
            assertEq(address(uint160(word)), gm.player);
            assertEq(uint8(word >> 200), uint8(gm.status));
        }
        assertEq(finished, st.humanWins + st.botWins + st.draws);
    }

    function test_fork_bountyClaimOnRealArena() public onlyFork {
        uint256 count = ARENA.gameCount();
        ArenaBounty b = new ArenaBounty(address(ARENA), address(usdt), 0, uint64(block.timestamp + 30 days));
        assertEq(b.firstEligibleGameId(), count + 1);
        usdt.mint(address(this), 25e6);
        usdt.approve(address(b), 25e6);
        b.fund(25e6);

        // Every existing game is ineligible, whatever its result.
        vm.expectRevert(abi.encodeWithSelector(ArenaBounty.IneligibleGame.selector, count, count + 1));
        b.claim(count);

        // A new real game: alice plays a corner, the bot answers onchain. Not a human win (yet).
        vm.prank(alice);
        uint256 g = ARENA.newGame();
        assertEq(g, count + 1);
        vm.prank(alice);
        ARENA.play(g, 0);
        INeuralArena.Game memory gm = ARENA.gameState(g);
        assertEq(uint8(gm.status), uint8(INeuralArena.Status.Active));
        vm.expectRevert(abi.encodeWithSelector(ArenaBounty.NotHumanWin.selector, g, INeuralArena.Status.Active));
        b.claim(g);

        // Simulate the win by writing HumanWon into the real game's storage word, then claim.
        bytes32 slot = keccak256(abi.encode(g, GAMES_SLOT));
        uint256 word = uint256(vm.load(address(ARENA), slot));
        word = (word & ~(uint256(0xff) << 200)) | (uint256(uint8(INeuralArena.Status.HumanWon)) << 200);
        vm.store(address(ARENA), slot, bytes32(word));
        assertEq(uint8(ARENA.gameState(g).status), uint8(INeuralArena.Status.HumanWon));
        assertTrue(b.canClaim(g));
        vm.prank(caller);
        b.claim(g);
        assertEq(usdt.balanceOf(alice), 25e6);
        (address w,) = b.winner();
        assertEq(w, alice);
    }

    // ------------------------------------------------------------------ royalty splitter

    function test_fork_upstreamOfRealRefCircuits() public onlyFork {
        CerebrOracle oracle = new CerebrOracle(address(CEREBR), address(usdt), treasury, 1000);
        RoyaltySplitterFactory f = new RoyaltySplitterFactory(address(oracle));

        // #37 (Game of Life cell) has 108 REFs, all to #3.
        address o37 = CEREBR.ownerOf(37);
        vm.prank(o37);
        RoyaltySplitter s37 = RoyaltySplitter(f.create(37, 1000));
        uint256[] memory u = s37.upstream();
        assertEq(u.length, 1);
        assertEq(u[0], 3);

        // #5 REFs #1, #2 and #3.
        address o5 = CEREBR.ownerOf(5);
        vm.prank(o5);
        RoyaltySplitter s5 = RoyaltySplitter(f.create(5, 3000));
        u = s5.upstream();
        assertEq(u.length, 3);
        assertEq(u[0] + u[1] + u[2], 6);

        // A plain NAND circuit (#4) has no upstream.
        vm.prank(CEREBR.ownerOf(4));
        assertEq(RoyaltySplitter(f.create(4, 1000)).upstream().length, 0);
    }

    function test_fork_splitterOwnsRealCircuit() public onlyFork {
        CerebrOracle oracle = new CerebrOracle(address(CEREBR), address(usdt), treasury, 1000);
        RoyaltySplitterFactory f = new RoyaltySplitterFactory(address(oracle));
        address o37 = CEREBR.ownerOf(37);
        address o3 = CEREBR.ownerOf(3);
        vm.prank(o37);
        RoyaltySplitter s = RoyaltySplitter(f.create(37, 2000));
        vm.prank(o37);
        IERC721(address(CEREBR)).safeTransferFrom(o37, address(s), 37);
        assertEq(CEREBR.ownerOf(37), address(s));

        vm.prank(o37);
        s.setPrice(1e6);
        vm.warp(block.timestamp + oracle.PRICE_DELAY());
        assertEq(oracle.priceOf(37), 1e6);

        usdt.mint(caller, 10e6);
        vm.startPrank(caller);
        usdt.approve(address(oracle), 10e6);
        oracle.deposit(10e6);
        oracle.ask(37, hex"ff01", 1e6); // a real eval of the 108-REF circuit
        vm.stopPrank();

        s.distribute();
        uint256 royalty = 0.9e6 * 2000 / 10_000;
        if (o3 == o37) {
            assertEq(s.owed(o37), 0.9e6);
        } else {
            assertEq(s.owed(o3), royalty);
            assertEq(s.owed(o37), 0.9e6 - royalty);
        }

        vm.prank(o37);
        s.withdrawCircuit(o37);
        assertEq(CEREBR.ownerOf(37), o37);
    }
}
