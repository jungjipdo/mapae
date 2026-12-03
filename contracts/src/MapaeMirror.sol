// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Client, IAny2EVMMessageReceiver} from "./interfaces/ICCIPRouter.sol";

/**
 * @title MapaeMirror
 * @notice Settlement-chain CCIP receiver (Ethereum Sepolia / Base) enforcing HSK Chain kill-switch revocations.
 *         Hardened against cross-model audit findings:
 *         - Implements ERC-165 supportsInterface(IAny2EVMMessageReceiver + IERC165) required by Chainlink CCIP OffRamp
 *         - Namespaces revocations by (sourceChainSelector, sourceRegistry, mandateId) to prevent cross-source collisions
 *         - Supports assertChainActive(sourceChainSelector, sourceRegistry, chainIds[]) so revoking a parent blocks all children
 */
contract MapaeMirror is IAny2EVMMessageReceiver {
    bytes4 private constant INTERFACE_ID_ERC165 = 0x01ffc9a7;

    address public immutable admin;
    address public immutable ccipRouter;

    mapping(uint64 => bool) public allowedSourceChains;
    mapping(uint64 => address) public allowedSourceRegistries;

    // Keyed by keccak256(abi.encode(sourceChainSelector, sourceRegistry, mandateId))
    mapping(bytes32 => bool) public revokedKeys;
    mapping(bytes32 => uint64) public revokedAtByKey;
    mapping(bytes32 => bytes32) public revocationMessageByKey;

    event SourceRegistryConfigured(uint64 indexed sourceChainSelector, address indexed registry);
    event MirrorRevoked(
        bytes32 indexed mandateId,
        uint64 indexed sourceChainSelector,
        address indexed sourceRegistry,
        uint64 revokedAt,
        bytes32 ccipMessageId
    );

    error Unauthorized(address caller);
    error SourceChainNotAllowed(uint64 sourceChainSelector);
    error SourceSenderNotAllowed(address sender);
    error MandateRevokedOnHSK(bytes32 mandateId, uint64 revokedAt);
    error ZeroAddress();
    error EmptyChainIds();

    constructor(address _ccipRouter) {
        if (_ccipRouter == address(0)) revert ZeroAddress();
        admin = msg.sender;
        ccipRouter = _ccipRouter;
    }

    /**
     * @notice Required by Chainlink CCIP OffRamp before invoking ccipReceive().
     */
    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return
            interfaceId == type(IAny2EVMMessageReceiver).interfaceId ||
            interfaceId == INTERFACE_ID_ERC165;
    }

    function setAllowedSourceRegistry(uint64 sourceChainSelector, address registry) external {
        if (msg.sender != admin) revert Unauthorized(msg.sender);
        if (registry == address(0)) revert ZeroAddress();
        allowedSourceChains[sourceChainSelector] = true;
        allowedSourceRegistries[sourceChainSelector] = registry;
        emit SourceRegistryConfigured(sourceChainSelector, registry);
    }

    function revocationKey(
        uint64 sourceChainSelector,
        address sourceRegistry,
        bytes32 mandateId
    ) public pure returns (bytes32) {
        return keccak256(abi.encode(sourceChainSelector, sourceRegistry, mandateId));
    }

    /**
     * @notice Called exclusively by the Chainlink CCIP Router on the settlement chain.
     */
    function ccipReceive(Client.Any2EVMMessage calldata message) external override {
        if (msg.sender != ccipRouter) revert Unauthorized(msg.sender);
        if (!allowedSourceChains[message.sourceChainSelector]) {
            revert SourceChainNotAllowed(message.sourceChainSelector);
        }

        address decodedSender = abi.decode(message.sender, (address));
        address expectedRegistry = allowedSourceRegistries[message.sourceChainSelector];
        if (decodedSender != expectedRegistry) {
            revert SourceSenderNotAllowed(decodedSender);
        }

        (bytes32 mandateId, uint64 revokedAt) = abi.decode(message.data, (bytes32, uint64));
        bytes32 key = revocationKey(message.sourceChainSelector, expectedRegistry, mandateId);

        revokedKeys[key] = true;
        revokedAtByKey[key] = revokedAt;
        revocationMessageByKey[key] = message.messageId;

        emit MirrorRevoked(mandateId, message.sourceChainSelector, expectedRegistry, revokedAt, message.messageId);
    }

    function _requireAllowedSource(uint64 sourceChainSelector, address sourceRegistry) internal view {
        if (!allowedSourceChains[sourceChainSelector]) {
            revert SourceChainNotAllowed(sourceChainSelector);
        }
        if (allowedSourceRegistries[sourceChainSelector] != sourceRegistry) {
            revert SourceSenderNotAllowed(sourceRegistry);
        }
    }

    /**
     * @notice Check whether a single mandateId from an authenticated HSK Registry is revoked.
     */
    function isRevoked(
        uint64 sourceChainSelector,
        address sourceRegistry,
        bytes32 mandateId
    ) public view returns (bool) {
        _requireAllowedSource(sourceChainSelector, sourceRegistry);
        return revokedKeys[revocationKey(sourceChainSelector, sourceRegistry, mandateId)];
    }

    /**
     * @notice Settlement guard check for a full delegation chain [childId, parentId, ..., rootId].
     *         Reverts if source is unauthenticated or if any node in the chain was revoked on HSK Chain.
     */
    function assertChainActive(
        uint64 sourceChainSelector,
        address sourceRegistry,
        bytes32[] calldata chainIds
    ) external view {
        _requireAllowedSource(sourceChainSelector, sourceRegistry);
        if (chainIds.length == 0) revert EmptyChainIds();
        for (uint256 i = 0; i < chainIds.length; i++) {
            bytes32 key = revocationKey(sourceChainSelector, sourceRegistry, chainIds[i]);
            if (revokedKeys[key]) {
                revert MandateRevokedOnHSK(chainIds[i], revokedAtByKey[key]);
            }
        }
    }

    /**
     * @notice Convenience single-ID guard for root mandates.
     */
    function assertActive(
        uint64 sourceChainSelector,
        address sourceRegistry,
        bytes32 mandateId
    ) external view {
        _requireAllowedSource(sourceChainSelector, sourceRegistry);
        bytes32 key = revocationKey(sourceChainSelector, sourceRegistry, mandateId);
        if (revokedKeys[key]) {
            revert MandateRevokedOnHSK(mandateId, revokedAtByKey[key]);
        }
    }
}
