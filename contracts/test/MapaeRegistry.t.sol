// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Client, IRouterClient, IAny2EVMMessageReceiver} from "../src/interfaces/ICCIPRouter.sol";
import {MapaeRegistry} from "../src/MapaeRegistry.sol";
import {MapaeMirror} from "../src/MapaeMirror.sol";

interface Vm {
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function deal(address, uint256) external;
    function warp(uint256) external;
    function expectRevert(bytes calldata) external;
    function expectRevert(bytes4) external;
}

interface IERC165Check {
    function supportsInterface(bytes4) external view returns (bool);
}

contract MockCCIPRouter is IRouterClient {
    uint256 public fixedFee = 0.001 ether;
    uint64 public sourceSelector;
    uint256 public nonce;

    constructor(uint64 _sourceSelector) {
        sourceSelector = _sourceSelector;
    }

    function isChainSupported(uint64) external pure returns (bool) {
        return true;
    }

    function getFee(uint64, Client.EVM2AnyMessage memory) external view returns (uint256) {
        return fixedFee;
    }

    function ccipSend(
        uint64,
        Client.EVM2AnyMessage calldata message
    ) external payable returns (bytes32 messageId) {
        require(msg.value >= fixedFee, "fee too low");
        nonce++;
        messageId = keccak256(abi.encode(block.chainid, msg.sender, nonce, message.data));

        address receiver = abi.decode(message.receiver, (address));
        // Mirror real Chainlink CCIP OffRamp ERC-165 check!
        require(
            IERC165Check(receiver).supportsInterface(type(IAny2EVMMessageReceiver).interfaceId),
            "receiver missing ERC165"
        );

        Client.Any2EVMMessage memory inbound = Client.Any2EVMMessage({
            messageId: messageId,
            sourceChainSelector: sourceSelector,
            sender: abi.encode(msg.sender),
            data: message.data,
            destTokenAmounts: new Client.EVMTokenAmount[](0)
        });
        IAny2EVMMessageReceiver(receiver).ccipReceive(inbound);
    }
}

/// @notice Smart-contract owner that rejects native ETH/HSK refunds (tests pull-refund fallback)
contract NonPayableOwner {
    function issue(
        MapaeRegistry reg,
        bytes32 salt,
        address signer,
        uint8 grade,
        uint256 cap,
        bytes32 scopeRoot,
        uint64 exp
    ) external returns (bytes32) {
        return reg.issue(salt, signer, grade, cap, scopeRoot, exp);
    }

    function revokeAndPropagate(
        MapaeRegistry reg,
        bytes32 mandateId,
        uint64 destSel,
        address destMirror
    ) external payable returns (bytes32) {
        return reg.revokeAndPropagate{value: msg.value}(mandateId, destSel, destMirror);
    }
}

contract MapaeRegistryTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint64 constant HSK_TESTNET_SELECTOR = 4356164186791070119;
    uint64 constant SEPOLIA_SELECTOR = 16015286601757825753;
    uint64 constant BASE_SEPOLIA_SELECTOR = 10344971235874465080;

    address constant OWNER = address(0x1111);
    address constant SIGNER = address(0x2222);
    address constant SUB_AGENT = address(0x3333);
    address constant REVIEW_API = address(0x4444);
    address constant HOMECRAFT = address(0x5555);
    address constant ROGUE_MERCHANT = address(0x7777);
    address constant ATTACKER = address(0x9999);

    MockCCIPRouter router;
    MapaeRegistry registry;
    MapaeMirror mirrorSepolia;
    MapaeMirror mirrorBase;

    bytes32 scopeRoot;
    bytes32[] proofReview;
    bytes32[] proofHomecraft;

    function _hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a <= b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function setUp() public {
        router = new MockCCIPRouter(HSK_TESTNET_SELECTOR);
        registry = new MapaeRegistry(address(router));
        mirrorSepolia = new MapaeMirror(address(router));
        mirrorBase = new MapaeMirror(address(router));

        mirrorSepolia.setAllowedSourceRegistry(HSK_TESTNET_SELECTOR, address(registry));
        mirrorBase.setAllowedSourceRegistry(HSK_TESTNET_SELECTOR, address(registry));
        vm.deal(OWNER, 10 ether);

        // Build 2-leaf merchant allowlist Merkle tree: {REVIEW_API, HOMECRAFT}
        bytes32 leafReview = keccak256(abi.encodePacked(REVIEW_API));
        bytes32 leafHomecraft = keccak256(abi.encodePacked(HOMECRAFT));
        scopeRoot = _hashPair(leafReview, leafHomecraft);

        proofReview = new bytes32[](1);
        proofReview[0] = leafHomecraft;

        proofHomecraft = new bytes32[](1);
        proofHomecraft[0] = leafReview;
    }

    function test_MirrorSupportsERC165ForCCIPOffRamp() public view {
        require(mirrorSepolia.supportsInterface(0x01ffc9a7), "missing IERC165");
        require(
            mirrorSepolia.supportsInterface(type(IAny2EVMMessageReceiver).interfaceId),
            "missing IAny2EVMMessageReceiver"
        );
        require(!mirrorSepolia.supportsInterface(0xffffffff), "must reject 0xffffffff");
    }

    function test_ZeroMandateIdRejectedEverywhere() public {
        require(!registry.isEffectiveActive(bytes32(0)), "zero id must be inactive");

        vm.prank(OWNER);
        vm.expectRevert(MapaeRegistry.InvalidMandateId.selector);
        registry.revoke(bytes32(0));

        vm.prank(SIGNER);
        vm.expectRevert(MapaeRegistry.InvalidMandateId.selector);
        registry.consume(bytes32(0), REVIEW_API, 1000, keccak256("o"), proofReview);
    }

    /// @notice Full humidifier mission + Merkle merchant allowlist + over-cap revert + multi-chain CCIP kill-switch
    function test_HumidifierMissionFullLifecycleAndMultiChainCcipRevoke() public {
        uint256 cap = 108_000_000; // 108.00 USDC
        uint64 expiry = uint64(block.timestamp + 12 hours);

        vm.prank(OWNER);
        bytes32 mandateId = registry.issue(keccak256("humidifier-001"), SIGNER, 2, cap, scopeRoot, expiry);
        require(registry.isEffectiveActive(mandateId), "should be active");

        // Rogue merchant outside Merkle scope MUST REVERT
        vm.prank(SIGNER);
        vm.expectRevert(
            abi.encodeWithSelector(MapaeRegistry.MerchantNotInScope.selector, ROGUE_MERCHANT, scopeRoot)
        );
        registry.consume(mandateId, ROGUE_MERCHANT, 30_000, keccak256("rogue-1"), proofReview);

        // 3 micro-payments to ReviewPulse API + 1 humidifier purchase at HomeCraft
        vm.startPrank(SIGNER);
        registry.consume(mandateId, REVIEW_API, 30_000, keccak256("rev-1"), proofReview);
        registry.consume(mandateId, REVIEW_API, 30_000, keccak256("rev-2"), proofReview);
        registry.consume(mandateId, REVIEW_API, 30_000, keccak256("rev-3"), proofReview);
        registry.consume(mandateId, HOMECRAFT, 100_080_000, keccak256("humidifier-1"), proofHomecraft);

        // Extra filter (23.04 USDC) exceeds remaining cap -> MUST REVERT ExceedsMapaeCap
        vm.expectRevert(
            abi.encodeWithSelector(MapaeRegistry.ExceedsMapaeCap.selector, 100_170_000, 23_040_000, cap)
        );
        registry.consume(mandateId, HOMECRAFT, 23_040_000, keccak256("filter-1"), proofHomecraft);

        registry.anchorReceipts(mandateId, keccak256("merkle-root-4"), 4, "hsp_batch_001");
        require(registry.getReceiptBatchCount(mandateId) == 1, "batch count mismatch");
        vm.stopPrank();

        // Revoke once and propagate to Sepolia, then propagate the same revoked mandate to Base!
        uint256 fee = registry.quoteRevocationFee(mandateId, SEPOLIA_SELECTOR, address(mirrorSepolia));
        vm.startPrank(OWNER);
        bytes32 msgSepolia = registry.revokeAndPropagate{value: fee}(
            mandateId,
            SEPOLIA_SELECTOR,
            address(mirrorSepolia)
        );
        bytes32 msgBase = registry.propagateRevocation{value: fee}(
            mandateId,
            BASE_SEPOLIA_SELECTOR,
            address(mirrorBase)
        );
        vm.stopPrank();

        require(msgSepolia != bytes32(0) && msgBase != bytes32(0), "missing ccip messages");
        require(
            registry.revocationCcipMessages(mandateId, SEPOLIA_SELECTOR) == msgSepolia &&
                registry.revocationCcipMessages(mandateId, BASE_SEPOLIA_SELECTOR) == msgBase,
            "multi-chain tracking mismatch"
        );
        require(mirrorSepolia.isRevoked(HSK_TESTNET_SELECTOR, address(registry), mandateId), "sepolia not revoked");
        require(mirrorBase.isRevoked(HSK_TESTNET_SELECTOR, address(registry), mandateId), "base not revoked");

        vm.expectRevert(
            abi.encodeWithSelector(MapaeMirror.MandateRevokedOnHSK.selector, mandateId, uint64(block.timestamp))
        );
        mirrorSepolia.assertActive(HSK_TESTNET_SELECTOR, address(registry), mandateId);
    }

    /// @notice Delegation chain: parent revocation cascades to child on BOTH HSK Registry and Sepolia Mirror!
    function test_DelegationChainReplayAndMirrorParentRevoke() public {
        uint64 expiry = uint64(block.timestamp + 6 hours);

        vm.prank(OWNER);
        bytes32 parentId = registry.issue(keccak256("parent"), SIGNER, 3, 200_000_000, scopeRoot, expiry);

        vm.prank(SIGNER);
        bytes32 childId = registry.delegate(parentId, keccak256("child"), SUB_AGENT, 50_000_000, expiry);

        // Child consumes orderHash -> parent CANNOT replay same orderHash in the same delegation tree!
        bytes32 sharedOrder = keccak256("shared-hsp-order");
        vm.prank(SUB_AGENT);
        registry.consume(childId, REVIEW_API, 10_000_000, sharedOrder, proofReview);

        vm.prank(SIGNER);
        vm.expectRevert(abi.encodeWithSelector(MapaeRegistry.OrderAlreadyConsumed.selector, parentId, sharedOrder));
        registry.consume(parentId, REVIEW_API, 10_000_000, sharedOrder, proofReview);

        // Revoke parent and propagate via CCIP -> mirror.assertChainActive([childId, parentId]) MUST REVERT!
        uint256 fee = registry.quoteRevocationFee(parentId, SEPOLIA_SELECTOR, address(mirrorSepolia));
        vm.prank(OWNER);
        registry.revokeAndPropagate{value: fee}(parentId, SEPOLIA_SELECTOR, address(mirrorSepolia));

        bytes32[] memory chain = registry.getAncestorChain(childId);
        require(chain.length == 2 && chain[0] == childId && chain[1] == parentId, "ancestor chain mismatch");

        vm.expectRevert(
            abi.encodeWithSelector(MapaeMirror.MandateRevokedOnHSK.selector, parentId, uint64(block.timestamp))
        );
        mirrorSepolia.assertChainActive(HSK_TESTNET_SELECTOR, address(registry), chain);
    }

    /// @notice Pull-refund fallback prevents DoS when contract owner rejects native refund
    function test_NonPayableOwnerPullRefundDoesNotRevertRevoke() public {
        NonPayableOwner contractOwner = new NonPayableOwner();
        vm.deal(address(contractOwner), 1 ether);

        bytes32 mandateId = contractOwner.issue(
            registry,
            keccak256("contract-owner"),
            SIGNER,
            1,
            50_000_000,
            bytes32(0),
            uint64(block.timestamp + 1 hours)
        );

        uint256 fee = registry.quoteRevocationFee(mandateId, SEPOLIA_SELECTOR, address(mirrorSepolia));
        contractOwner.revokeAndPropagate{value: fee + 0.005 ether}(
            registry,
            mandateId,
            SEPOLIA_SELECTOR,
            address(mirrorSepolia)
        );
        require(registry.pendingRefunds(address(contractOwner)) == 0.005 ether, "pull refund not credited");
        require(mirrorSepolia.isRevoked(HSK_TESTNET_SELECTOR, address(registry), mandateId), "mirror not revoked");
    }

    function test_MirrorRejectsSpoofedRouterAndSender() public {
        Client.Any2EVMMessage memory fakeMsg = Client.Any2EVMMessage({
            messageId: keccak256("fake"),
            sourceChainSelector: HSK_TESTNET_SELECTOR,
            sender: abi.encode(ATTACKER),
            data: abi.encode(keccak256("m1"), uint64(block.timestamp)),
            destTokenAmounts: new Client.EVMTokenAmount[](0)
        });

        vm.prank(ATTACKER);
        vm.expectRevert(abi.encodeWithSelector(MapaeMirror.Unauthorized.selector, ATTACKER));
        mirrorSepolia.ccipReceive(fakeMsg);

        vm.prank(address(router));
        vm.expectRevert(abi.encodeWithSelector(MapaeMirror.SourceSenderNotAllowed.selector, ATTACKER));
        mirrorSepolia.ccipReceive(fakeMsg);
    }

    function test_MirrorGuardsRejectUnauthenticatedSourceAndRegistry() public {
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = keccak256("m1");

        vm.expectRevert(abi.encodeWithSelector(MapaeMirror.SourceChainNotAllowed.selector, uint64(999999)));
        mirrorSepolia.assertChainActive(999999, address(registry), ids);

        vm.expectRevert(abi.encodeWithSelector(MapaeMirror.SourceSenderNotAllowed.selector, ATTACKER));
        mirrorSepolia.assertChainActive(HSK_TESTNET_SELECTOR, ATTACKER, ids);

        vm.expectRevert(abi.encodeWithSelector(MapaeMirror.SourceSenderNotAllowed.selector, ATTACKER));
        mirrorSepolia.isRevoked(HSK_TESTNET_SELECTOR, ATTACKER, ids[0]);
    }
}
