// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MapaeMirror} from "../src/MapaeMirror.sol";

interface VmDeployMirror {
    function envUint(string calldata) external returns (uint256);
    function envAddress(string calldata) external returns (address);
    function startBroadcast(uint256) external;
    function stopBroadcast() external;
}

/**
 * @notice Deploy MapaeMirror on Ethereum Sepolia (11155111) or Base Mainnet (8453),
 *         wired to accept CCIP kill-switch revocations from HSK Chain's MapaeRegistry.
 */
contract DeployMirror {
    VmDeployMirror constant vm = VmDeployMirror(address(uint160(uint256(keccak256("hevm cheat code")))));

    address constant CCIP_ROUTER_SEPOLIA = 0x0BF3dE8c5D3e8A2B34D2BEeB17ABfCeBaf363A59;
    address constant CCIP_ROUTER_BASE = 0x881e3A65B4d4a04dD529061dd0071cf975F58bCD;

    uint64 constant HSK_TESTNET_SELECTOR = 4356164186791070119;
    uint64 constant HSK_MAINNET_SELECTOR = 7613811247471741961;

    function run() external returns (MapaeMirror deployed) {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address hskRegistry = vm.envAddress("MAPAE_REGISTRY_ADDRESS");

        address router;
        uint64 sourceSelector;
        if (block.chainid == 11155111) {
            router = CCIP_ROUTER_SEPOLIA;
            sourceSelector = HSK_TESTNET_SELECTOR;
        } else if (block.chainid == 8453) {
            router = CCIP_ROUTER_BASE;
            sourceSelector = HSK_MAINNET_SELECTOR;
        } else {
            revert("Unsupported mirror chainid");
        }

        vm.startBroadcast(pk);
        deployed = new MapaeMirror(router);
        deployed.setAllowedSourceRegistry(sourceSelector, hskRegistry);
        vm.stopBroadcast();
    }
}
