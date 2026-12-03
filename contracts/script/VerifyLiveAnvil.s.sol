// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Client, IAny2EVMMessageReceiver, IRouterClient} from "../src/interfaces/ICCIPRouter.sol";
import {MapaeRegistry} from "../src/MapaeRegistry.sol";
import {MapaeMirror} from "../src/MapaeMirror.sol";

interface VmAnvil {
    function envUint(string calldata) external returns (uint256);
    function startBroadcast(uint256) external;
    function stopBroadcast() external;
}

/**
 * @notice Local Anvil CCIP Router that executes synchronous real cross-contract ccipReceive delivery
 *         for live JSON-RPC transaction verification.
 */
contract LocalAnvilCCIPRouter is IRouterClient {
    uint64 public immutable sourceSelector;
    uint256 public immutable flatFeeWei;
    uint256 public nonce;

    constructor(uint64 _sourceSelector, uint256 _flatFeeWei) {
        sourceSelector = _sourceSelector;
        flatFeeWei = _flatFeeWei;
    }

    function isChainSupported(uint64) external pure override returns (bool) {
        return true;
    }

    function getFee(uint64, Client.EVM2AnyMessage memory) external view override returns (uint256) {
        return flatFeeWei;
    }

    function ccipSend(
        uint64 destinationChainSelector,
        Client.EVM2AnyMessage calldata message
    ) external payable override returns (bytes32 messageId) {
        require(msg.value >= flatFeeWei, "INSUFFICIENT_FEE");
        nonce += 1;
        messageId = keccak256(abi.encode(block.chainid, destinationChainSelector, msg.sender, nonce, message.data));
        address receiver = abi.decode(message.receiver, (address));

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

contract DeployLocalAnvilStack {
    VmAnvil constant vm = VmAnvil(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint64 constant HSK_TESTNET_SELECTOR = 4356164186791070119;

    function run()
        external
        returns (LocalAnvilCCIPRouter router, MapaeRegistry registry, MapaeMirror mirror)
    {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        vm.startBroadcast(pk);
        router = new LocalAnvilCCIPRouter(HSK_TESTNET_SELECTOR, 0.001 ether);
        registry = new MapaeRegistry(address(router));
        mirror = new MapaeMirror(address(router));
        mirror.setAllowedSourceRegistry(HSK_TESTNET_SELECTOR, address(registry));
        vm.stopBroadcast();
    }
}
