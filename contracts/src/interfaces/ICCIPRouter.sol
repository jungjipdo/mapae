// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title Chainlink CCIP v1.2.0 Minimal Interfaces
 * @notice Matches official Chainlink CCIP Router v1.2.0 ABI on HashKey Chain
 *         Testnet (0x1360c71dd2458B6d4A5Ad5946d9011BafA0435d7) &
 *         Mainnet (0xf2Fd62c083F3BF324e99ce157D1a42d7EbA77f1d).
 */
library Client {
    struct EVMTokenAmount {
        address token;
        uint256 amount;
    }

    struct Any2EVMMessage {
        bytes32 messageId;
        uint64 sourceChainSelector;
        bytes sender;
        bytes data;
        EVMTokenAmount[] destTokenAmounts;
    }

    struct EVM2AnyMessage {
        bytes receiver;
        bytes data;
        EVMTokenAmount[] tokenAmounts;
        address feeToken; // address(0) = native gas token (HSK)
        bytes extraArgs;
    }

    // bytes4(keccak256("CCIP EVMExtraArgsV1"))
    bytes4 public constant EVM_EXTRA_ARGS_V1_TAG = 0x97a657c9;

    struct EVMExtraArgsV1 {
        uint256 gasLimit;
    }

    function argsToBytes(EVMExtraArgsV1 memory extraArgs) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(EVM_EXTRA_ARGS_V1_TAG, extraArgs);
    }
}

interface IRouterClient {
    function isChainSupported(uint64 destChainSelector) external view returns (bool supported);

    function getFee(
        uint64 destinationChainSelector,
        Client.EVM2AnyMessage memory message
    ) external view returns (uint256 fee);

    function ccipSend(
        uint64 destinationChainSelector,
        Client.EVM2AnyMessage calldata message
    ) external payable returns (bytes32 messageId);
}

interface IAny2EVMMessageReceiver {
    function ccipReceive(Client.Any2EVMMessage calldata message) external;
}
