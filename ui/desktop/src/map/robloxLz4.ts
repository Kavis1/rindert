import { RobloxAssetError } from './robloxDelivery';

// rbxm-parser reads raw LZ4 blocks. The desktop importer only decodes them.
function decodeBlock(source: Uint8Array, output: Uint8Array): number {
  let read = 0;
  let written = 0;

  const length = (initial: number) => {
    let count = initial;
    if (initial !== 15) return count;
    let extension: number;
    do {
      if (read >= source.length) throw new RobloxAssetError('unsupported');
      extension = source[read++];
      count += extension;
    } while (extension === 255);
    return count;
  };

  while (read < source.length) {
    const token = source[read++];
    const literals = length(token >> 4);
    if (read + literals > source.length || written + literals > output.length) {
      throw new RobloxAssetError('unsupported');
    }
    output.set(source.subarray(read, read + literals), written);
    read += literals;
    written += literals;
    if (read === source.length) break;

    if (read + 2 > source.length) throw new RobloxAssetError('unsupported');
    const distance = source[read] | (source[read + 1] << 8);
    read += 2;
    const matches = length(token & 15) + 4;
    if (distance === 0 || distance > written || written + matches > output.length) {
      throw new RobloxAssetError('unsupported');
    }
    for (let i = 0; i < matches; i++) {
      output[written] = output[written - distance];
      written++;
    }
  }

  if (written !== output.length) throw new RobloxAssetError('unsupported');
  return written;
}

function encodeBlock(): never {
  throw new RobloxAssetError('unsupported');
}

export default { decodeBlock, encodeBlock };
