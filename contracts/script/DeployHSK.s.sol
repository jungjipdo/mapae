// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MapaeRegistry} from "../src/MapaeRegistry.sol";

interface VmDeploy {
    function envUint(string calldata) external returns (uint256);
    function startBroadcast(uint256) external;
    function stopBroadcast() external;
}

/**
 * @notice Deploy MapaeRegistry on HSK Chain Testnet (133) or Mainnet (177).
 *         Automatically binds the official Chainlink CCIP Router by chainid.
 *         Testnet: forge script script/DeployHSK.s.sol --rpc-url hsk_testnet --broadcast --verify
 *         Mainnet: forge script script/DeployHSK.s.sol --rpc-url hsk_mainnet --broadcast --verify
 */
contract DeployHSK {
    VmDeploy constant vm = VmDeploy(address(uint160(uint256(keccak256("hevm cheat code")))));

    address constant CCIP_ROUTER_HSK_TESTNET = 0x1360c71dd2458B6d4A5Ad5946d9011BafA0435d7;
    address constant CCIP_ROUTER_HSK_MAINNET = 0xf2Fd62c083F3BF324e99ce157D1a42d7EbA77f1d;

    function run() external returns (MapaeRegistry deployed) {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address router;
        if (block.chainid == 133) {
            router = CCIP_ROUTER_HSK_TESTNET;
        } else if (block.chainid == 177) {
            router = CCIP_ROUTER_HSK_MAINNET;
        } else {
            revert("Unsupported HSK chainid");
        }

        vm.startBroadcast(pk);
        deployed = new MapaeRegistry(router);
        vm.stopBroadcast();
    }
}
