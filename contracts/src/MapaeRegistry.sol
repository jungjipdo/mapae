// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Client, IRouterClient} from "./interfaces/ICCIPRouter.sol";

/**
 * @title MapaeRegistry
 * @notice On-chain authority ledger for Mapae task-scoped AI assistant payment mandates on HSK Chain.
 *         Hardened against cross-model audit findings (GPT + Claude):
 *         - Rejects bytes32(0) mandate IDs and supports deterministic owner+salt ID derivation (anti front-run)
 *         - Cryptographically binds allowed merchants to scopeHash via Merkle proof (or open scope if bytes32(0))
 *         - Enforces global per-root-tree order replay protection across parent/child/sibling delegations
 *         - Separates local revoke() from multi-chain propagateRevocation() and uses pull-refund fallback for excess fees
 *         - Tracks rootId per delegation node so settlement mirrors block all descendants when any ancestor is revoked
 */
contract MapaeRegistry {
    struct Mapae {
        address owner;
        address agentSigner;
        bytes32 parentId;        // bytes32(0) for root mapae
        bytes32 rootId;          // root mandateId of the delegation tree
        uint8 horseGrade;        // 1..5필 (tier encoding)
        uint256 budgetCap;       // 6-decimal USDC raw cap
        uint256 spent;           // cumulative consumed amount
        bytes32 scopeHash;       // Merkle root of allowed merchant addresses (bytes32(0) = unrestricted demo scope)
        uint64 issuedAt;
        uint64 expiresAt;
        bool revoked;
        bool closed;
    }

    struct ReceiptBatch {
        bytes32 merkleRoot;
        uint32 receiptCount;
        uint64 anchoredAt;
        string hspRef;
    }

    // === Storage ===
    address public immutable admin;
    IRouterClient public ccipRouter;
    uint256 public ccipGasLimit = 200_000;

    mapping(bytes32 => Mapae) public mapaes;
    // Replay protection scoped to delegation tree rootId => hspOrderHash => consumed
    mapping(bytes32 => mapping(bytes32 => bool)) public consumedOrders;
    mapping(bytes32 => ReceiptBatch[]) public receiptBatches;
    // Multi-chain CCIP revocation tracking: mandateId => destChainSelector => messageId
    mapping(bytes32 => mapping(uint64 => bytes32)) public revocationCcipMessages;
    // Pull-refund fallback if a smart-contract owner cannot receive native HSK refunds
    mapping(address => uint256) public pendingRefunds;

    // === Events (human-readable on Blockscout) ===
    event MapaeIssued(
        bytes32 indexed mandateId,
        address indexed owner,
        address indexed agentSigner,
        uint8 horseGrade,
        uint256 budgetCap,
        bytes32 scopeHash,
        uint64 expiresAt
    );

    event MapaeDelegated(
        bytes32 indexed parentId,
        bytes32 indexed childId,
        bytes32 indexed rootId,
        address subAgent,
        uint256 subCap,
        uint64 expiresAt
    );

    event PaymentConsumed(
        bytes32 indexed mandateId,
        address indexed merchant,
        uint256 amount,
        uint256 newTotalSpent,
        bytes32 indexed hspOrderHash
    );

    event ReceiptBatchAnchored(
        bytes32 indexed mandateId,
        uint256 indexed batchIndex,
        bytes32 merkleRoot,
        uint32 receiptCount,
        string hspRef
    );

    event MapaeClosed(
        bytes32 indexed mandateId,
        uint256 totalSpent,
        uint256 unusedRefundCap
    );

    event MapaeRevoked(
        bytes32 indexed mandateId,
        address indexed revokedBy,
        uint64 revokedAt
    );

    event RevocationPropagated(
        bytes32 indexed mandateId,
        uint64 indexed destChainSelector,
        address indexed destMirror,
        bytes32 ccipMessageId
    );

    event RefundCredited(address indexed recipient, uint256 amount);
    event RefundWithdrawn(address indexed recipient, uint256 amount);

    // === Custom Errors ===
    error InvalidMandateId();
    error MapaeAlreadyExists(bytes32 mandateId);
    error MapaeNotFound(bytes32 mandateId);
    error MapaeNotRevoked(bytes32 mandateId);
    error InvalidHorseGrade(uint8 grade);
    error InvalidBudgetCap();
    error InvalidExpiry();
    error ZeroAddress();
    error Unauthorized(address caller);
    error MapaeAlreadyRevoked(bytes32 mandateId);
    error MapaeAlreadyClosed(bytes32 mandateId);
    error MapaeExpired(bytes32 mandateId, uint64 expiresAt);
    error ParentChainInactive(bytes32 inactiveAncestorId);
    error ExceedsMapaeCap(uint256 spent, uint256 attempted, uint256 cap);
    error OrderAlreadyConsumed(bytes32 rootId, bytes32 hspOrderHash);
    error MerchantNotInScope(address merchant, bytes32 scopeRoot);
    error DelegationDepthExceeded();
    error CcipRouterNotSet();
    error InsufficientCcipFee(uint256 provided, uint256 required);
    error NothingToWithdraw();

    uint8 public constant MAX_DELEGATION_DEPTH = 4;

    constructor(address _ccipRouter) {
        admin = msg.sender;
        if (_ccipRouter != address(0)) {
            ccipRouter = IRouterClient(_ccipRouter);
        }
    }

    function setCcipRouter(address _ccipRouter) external {
        if (msg.sender != admin) revert Unauthorized(msg.sender);
        ccipRouter = IRouterClient(_ccipRouter);
    }

    function setCcipGasLimit(uint256 _gasLimit) external {
        if (msg.sender != admin) revert Unauthorized(msg.sender);
        ccipGasLimit = _gasLimit;
    }

    /**
     * @notice Derive a front-run-proof mandateId bound to the issuing owner and salt.
     */
    function deriveMandateId(address owner, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), owner, salt));
    }

    /**
     * @notice Derive a front-run-proof child mandateId bound to parentId and salt.
     */
    function deriveChildMandateId(bytes32 parentId, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), parentId, salt));
    }

    /**
     * @notice Issue a root Mapae using owner-bound salt derivation (prevents ID front-running).
     */
    function issue(
        bytes32 salt,
        address agentSigner,
        uint8 horseGrade,
        uint256 budgetCap,
        bytes32 scopeHash,
        uint64 expiresAt
    ) external returns (bytes32 mandateId) {
        if (agentSigner == address(0)) revert ZeroAddress();
        if (horseGrade < 1 || horseGrade > 5) revert InvalidHorseGrade(horseGrade);
        if (budgetCap == 0) revert InvalidBudgetCap();
        if (expiresAt <= block.timestamp) revert InvalidExpiry();

        mandateId = deriveMandateId(msg.sender, salt);
        if (mandateId == bytes32(0)) revert InvalidMandateId();
        if (mapaes[mandateId].owner != address(0)) revert MapaeAlreadyExists(mandateId);

        mapaes[mandateId] = Mapae({
            owner: msg.sender,
            agentSigner: agentSigner,
            parentId: bytes32(0),
            rootId: mandateId,
            horseGrade: horseGrade,
            budgetCap: budgetCap,
            spent: 0,
            scopeHash: scopeHash,
            issuedAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            revoked: false,
            closed: false
        });

        emit MapaeIssued(mandateId, msg.sender, agentSigner, horseGrade, budgetCap, scopeHash, expiresAt);
    }

    /**
     * @notice Delegate a bounded child Mapae from an active parent Mapae.
     */
    function delegate(
        bytes32 parentId,
        bytes32 childSalt,
        address subAgent,
        uint256 subCap,
        uint64 expiresAt
    ) external returns (bytes32 childId) {
        if (parentId == bytes32(0)) revert InvalidMandateId();
        Mapae storage parent = mapaes[parentId];
        if (parent.owner == address(0)) revert MapaeNotFound(parentId);
        if (msg.sender != parent.owner && msg.sender != parent.agentSigner) {
            revert Unauthorized(msg.sender);
        }
        if (subAgent == address(0)) revert ZeroAddress();
        if (subCap == 0) revert InvalidBudgetCap();

        _requireChainActive(parentId);
        if (_depth(parentId) + 1 > MAX_DELEGATION_DEPTH) revert DelegationDepthExceeded();

        uint256 parentRemaining = parent.budgetCap - parent.spent;
        if (subCap > parentRemaining) {
            revert ExceedsMapaeCap(parent.spent, subCap, parent.budgetCap);
        }

        uint64 effectiveExpiry = expiresAt < parent.expiresAt ? expiresAt : parent.expiresAt;
        if (effectiveExpiry <= block.timestamp) revert InvalidExpiry();

        childId = deriveChildMandateId(parentId, childSalt);
        if (childId == bytes32(0)) revert InvalidMandateId();
        if (mapaes[childId].owner != address(0)) revert MapaeAlreadyExists(childId);

        mapaes[childId] = Mapae({
            owner: parent.owner,
            agentSigner: subAgent,
            parentId: parentId,
            rootId: parent.rootId,
            horseGrade: parent.horseGrade,
            budgetCap: subCap,
            spent: 0,
            scopeHash: parent.scopeHash,
            issuedAt: uint64(block.timestamp),
            expiresAt: effectiveExpiry,
            revoked: false,
            closed: false
        });

        emit MapaeDelegated(parentId, childId, parent.rootId, subAgent, subCap, effectiveExpiry);
    }

    /**
     * @notice Record and enforce cumulative consumption across the Mapae and its full ancestor chain.
     *         If scopeHash != bytes32(0), cryptographically verifies `merchant` inclusion via Merkle proof.
     */
    function consume(
        bytes32 mandateId,
        address merchant,
        uint256 amount,
        bytes32 hspOrderHash,
        bytes32[] calldata merchantProof
    ) external {
        if (mandateId == bytes32(0)) revert InvalidMandateId();
        Mapae storage m = mapaes[mandateId];
        if (m.owner == address(0)) revert MapaeNotFound(mandateId);
        if (msg.sender != m.agentSigner && msg.sender != m.owner) {
            revert Unauthorized(msg.sender);
        }
        if (merchant == address(0)) revert ZeroAddress();
        if (amount == 0) revert InvalidBudgetCap();

        if (m.scopeHash != bytes32(0)) {
            bytes32 leaf = keccak256(abi.encodePacked(merchant));
            if (!_verifyMerkleProof(merchantProof, m.scopeHash, leaf)) {
                revert MerchantNotInScope(merchant, m.scopeHash);
            }
        }

        bytes32 rootId = m.rootId;
        if (consumedOrders[rootId][hspOrderHash]) {
            revert OrderAlreadyConsumed(rootId, hspOrderHash);
        }

        // Enforce active state & cumulative cap up the entire delegation chain
        bytes32 cursor = mandateId;
        uint8 hops = 0;
        while (cursor != bytes32(0)) {
            if (hops > MAX_DELEGATION_DEPTH) revert DelegationDepthExceeded();
            Mapae storage node = mapaes[cursor];
            if (node.revoked) revert ParentChainInactive(cursor);
            if (node.closed) revert MapaeAlreadyClosed(cursor);
            if (block.timestamp >= node.expiresAt) revert MapaeExpired(cursor, node.expiresAt);
            if (node.spent + amount > node.budgetCap) {
                revert ExceedsMapaeCap(node.spent, amount, node.budgetCap);
            }
            node.spent += amount;
            cursor = node.parentId;
            hops++;
        }

        consumedOrders[rootId][hspOrderHash] = true;
        emit PaymentConsumed(mandateId, merchant, amount, m.spent, hspOrderHash);
    }

    function anchorReceipts(
        bytes32 mandateId,
        bytes32 merkleRoot,
        uint32 receiptCount,
        string calldata hspRef
    ) external {
        if (mandateId == bytes32(0)) revert InvalidMandateId();
        Mapae storage m = mapaes[mandateId];
        if (m.owner == address(0)) revert MapaeNotFound(mandateId);
        if (msg.sender != m.owner && msg.sender != m.agentSigner) {
            revert Unauthorized(msg.sender);
        }

        uint256 idx = receiptBatches[mandateId].length;
        receiptBatches[mandateId].push(
            ReceiptBatch({
                merkleRoot: merkleRoot,
                receiptCount: receiptCount,
                anchoredAt: uint64(block.timestamp),
                hspRef: hspRef
            })
        );

        emit ReceiptBatchAnchored(mandateId, idx, merkleRoot, receiptCount, hspRef);
    }

    function close(bytes32 mandateId) external {
        if (mandateId == bytes32(0)) revert InvalidMandateId();
        Mapae storage m = mapaes[mandateId];
        if (m.owner == address(0)) revert MapaeNotFound(mandateId);
        if (msg.sender != m.owner && msg.sender != m.agentSigner) {
            revert Unauthorized(msg.sender);
        }
        if (m.revoked) revert MapaeAlreadyRevoked(mandateId);
        if (m.closed) revert MapaeAlreadyClosed(mandateId);

        m.closed = true;
        emit MapaeClosed(mandateId, m.spent, m.budgetCap - m.spent);
    }

    /**
     * @notice Revoke a Mapae locally on HSK Chain. Separated from CCIP dispatch so
     *         owners can subsequently propagate to multiple chains or retry failed messages.
     */
    function revoke(bytes32 mandateId) public {
        if (mandateId == bytes32(0)) revert InvalidMandateId();
        Mapae storage m = mapaes[mandateId];
        if (m.owner == address(0)) revert MapaeNotFound(mandateId);
        if (msg.sender != m.owner) revert Unauthorized(msg.sender);
        if (m.revoked) revert MapaeAlreadyRevoked(mandateId);

        m.revoked = true;
        emit MapaeRevoked(mandateId, msg.sender, uint64(block.timestamp));
    }

    function quoteRevocationFee(
        bytes32 mandateId,
        uint64 destChainSelector,
        address destMirror
    ) public view returns (uint256) {
        if (mandateId == bytes32(0)) revert InvalidMandateId();
        if (address(ccipRouter) == address(0)) revert CcipRouterNotSet();
        Client.EVM2AnyMessage memory message = _buildRevokeMessage(mandateId, uint64(block.timestamp), destMirror);
        return ccipRouter.getFee(destChainSelector, message);
    }

    /**
     * @notice Propagate an already-revoked Mapae to any supported destination settlement chain via Chainlink CCIP.
     *         Can be called multiple times for multi-chain propagation (e.g., Sepolia + Base).
     */
    function propagateRevocation(
        bytes32 mandateId,
        uint64 destChainSelector,
        address destMirror
    ) public payable returns (bytes32 messageId) {
        if (mandateId == bytes32(0)) revert InvalidMandateId();
        if (destMirror == address(0)) revert ZeroAddress();
        if (address(ccipRouter) == address(0)) revert CcipRouterNotSet();

        Mapae storage m = mapaes[mandateId];
        if (m.owner == address(0)) revert MapaeNotFound(mandateId);
        if (msg.sender != m.owner) revert Unauthorized(msg.sender);
        if (!m.revoked) revert MapaeNotRevoked(mandateId);

        uint64 revokedAt = uint64(block.timestamp);
        Client.EVM2AnyMessage memory message = _buildRevokeMessage(mandateId, revokedAt, destMirror);
        uint256 fee = ccipRouter.getFee(destChainSelector, message);
        if (msg.value < fee) revert InsufficientCcipFee(msg.value, fee);

        messageId = ccipRouter.ccipSend{value: fee}(destChainSelector, message);
        revocationCcipMessages[mandateId][destChainSelector] = messageId;

        emit RevocationPropagated(mandateId, destChainSelector, destMirror, messageId);

        uint256 excess = msg.value - fee;
        if (excess > 0) {
            (bool ok, ) = msg.sender.call{value: excess}("");
            if (!ok) {
                pendingRefunds[msg.sender] += excess;
                emit RefundCredited(msg.sender, excess);
            }
        }
    }

    /**
     * @notice One-click convenience: revoke locally (if not yet revoked) and immediately propagate via CCIP.
     */
    function revokeAndPropagate(
        bytes32 mandateId,
        uint64 destChainSelector,
        address destMirror
    ) external payable returns (bytes32 messageId) {
        if (mandateId == bytes32(0)) revert InvalidMandateId();
        Mapae storage m = mapaes[mandateId];
        if (m.owner == address(0)) revert MapaeNotFound(mandateId);
        if (msg.sender != m.owner) revert Unauthorized(msg.sender);

        if (!m.revoked) {
            revoke(mandateId);
        }
        return propagateRevocation(mandateId, destChainSelector, destMirror);
    }

    function withdrawRefund() external {
        uint256 amount = pendingRefunds[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        pendingRefunds[msg.sender] = 0;
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "withdraw failed");
        emit RefundWithdrawn(msg.sender, amount);
    }

    function isEffectiveActive(bytes32 mandateId) external view returns (bool) {
        if (mandateId == bytes32(0) || mapaes[mandateId].owner == address(0)) return false;
        bytes32 cursor = mandateId;
        uint8 hops = 0;
        while (cursor != bytes32(0)) {
            if (hops > MAX_DELEGATION_DEPTH) return false;
            Mapae storage node = mapaes[cursor];
            if (node.revoked || node.closed || block.timestamp >= node.expiresAt) {
                return false;
            }
            cursor = node.parentId;
            hops++;
        }
        return true;
    }

    /**
     * @notice Return the full ancestor chain [mandateId, parentId, ..., rootId] for cross-chain mirror verification.
     */
    function getAncestorChain(bytes32 mandateId) external view returns (bytes32[] memory chain) {
        if (mandateId == bytes32(0) || mapaes[mandateId].owner == address(0)) revert MapaeNotFound(mandateId);
        uint8 count = 1 + _depth(mandateId);
        chain = new bytes32[](count);
        bytes32 cursor = mandateId;
        for (uint8 i = 0; i < count; i++) {
            chain[i] = cursor;
            cursor = mapaes[cursor].parentId;
        }
    }

    function getReceiptBatchCount(bytes32 mandateId) external view returns (uint256) {
        return receiptBatches[mandateId].length;
    }

    function _requireChainActive(bytes32 mandateId) internal view {
        bytes32 cursor = mandateId;
        uint8 hops = 0;
        while (cursor != bytes32(0)) {
            if (hops > MAX_DELEGATION_DEPTH) revert DelegationDepthExceeded();
            Mapae storage node = mapaes[cursor];
            if (node.revoked) revert ParentChainInactive(cursor);
            if (node.closed) revert MapaeAlreadyClosed(cursor);
            if (block.timestamp >= node.expiresAt) revert MapaeExpired(cursor, node.expiresAt);
            cursor = node.parentId;
            hops++;
        }
    }

    function _depth(bytes32 mandateId) internal view returns (uint8 d) {
        bytes32 cursor = mapaes[mandateId].parentId;
        while (cursor != bytes32(0)) {
            d++;
            if (d > MAX_DELEGATION_DEPTH) revert DelegationDepthExceeded();
            cursor = mapaes[cursor].parentId;
        }
    }

    function _verifyMerkleProof(
        bytes32[] calldata proof,
        bytes32 root,
        bytes32 leaf
    ) internal pure returns (bool) {
        bytes32 computed = leaf;
        for (uint256 i = 0; i < proof.length; i++) {
            bytes32 sibling = proof[i];
            computed = computed <= sibling
                ? keccak256(abi.encodePacked(computed, sibling))
                : keccak256(abi.encodePacked(sibling, computed));
        }
        return computed == root;
    }

    function _buildRevokeMessage(
        bytes32 mandateId,
        uint64 revokedAt,
        address destMirror
    ) internal view returns (Client.EVM2AnyMessage memory) {
        return Client.EVM2AnyMessage({
            receiver: abi.encode(destMirror),
            data: abi.encode(mandateId, revokedAt),
            tokenAmounts: new Client.EVMTokenAmount[](0),
            feeToken: address(0), // native HSK
            extraArgs: Client.argsToBytes(Client.EVMExtraArgsV1({gasLimit: ccipGasLimit}))
        });
    }
}
