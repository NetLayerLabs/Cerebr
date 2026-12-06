// Minimal ABIs the services read. The full ones live in sdk/src/tapeout and sdk/src/accelerate; these
// are kept local so the services only depend on the few read-only views they call.

import { parseAbi } from 'viem';

export const circuitsAbi = parseAbi([
  'function circuitInfo(uint256 id) view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount)',
  'function eval(uint256 id, bytes inputs) view returns (bytes)',
  'function ownerOf(uint256 tokenId) view returns (address)',
]);

export const oracleReadAbi = parseAbi([
  'function priceOf(uint256 circuitId) view returns (uint256)',
  'function stats(uint256 circuitId) view returns (uint64 calls, uint256 revenue)',
]);

export const subscriptionsReadAbi = parseAbi([
  'function isActive(uint256 planId, address user) view returns (bool)',
  'function expiry(uint256 planId, address user) view returns (uint64)',
]);
