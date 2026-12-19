/** Verified OCI config digests for published relay images that implement the RADIUS gate.
 * RouterOS file imports expose the architecture-specific image-id and only the version in tag.
 * A misleading tag or setting on the earlier public-only relay must never authorize a managed start.
 */
export const whatsappManagedImages: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "1.1.0",
    new Set([
      "784a447287a5e6c06d29254cac51b6c154071fbe5a1700a6b8611b8fe8b06bbc",
      "1577c9b88b772a8cb07c64f83c88951d7497beb8c5db4575f7349551bc20798d",
    ]),
  ],
  [
    "1.1.1",
    new Set([
      "b05e3a9e780c3038145cb9180c9e89aa9c95477cf915131d116a232be894e3cc",
      "8cec00f6ab048962400d68ed8946fe5f1d7988bd46b2c1ee2ad36cf8a8044996",
    ]),
  ],
  [
    "1.1.4",
    new Set([
      "86f48e8e50954b340b5fbb49cfeee86741212a48a0cb16ed33d19378a7c141dc",
      "ef51061fcf6225d3bd7dec81b797894fd1fe173ae3d952e7a5d3deda7c7c789d",
    ]),
  ],
  [
    "1.2.0",
    new Set([
      "b2adf5cab7a9266b1c5c129069919204b6e67c99d1be3cc0645c6b8d145356f2",
      "3db781058cc31b8a03e1edf56930721ae2054d9d4efb3835dc5ddc9ce072ccc1",
    ]),
  ],
]);

const atlasManagedImages: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "1.4.1",
    new Set<string>([
      "257fa56bc9f0a8cf37c42ae5df4373d93e0a1214287d0457508442ff84b30302",
      "32be431be115e835a660726778e826b52f8728f6115dee50d8597f752fc0aa6c",
    ]),
  ],
  [
    "1.5.0",
    new Set<string>([
      "bfbec254ebf906dd3a27c56a373e3add56282fd77b2c6cc796c089f2db1ea2e1",
      "55595f88b052f9a05f3250423c03f1b7377c4919f4eee3b34bfdc00d32b6730d",
    ]),
  ],
  [
    "1.5.1",
    new Set<string>([
      "2b57d200f1456cdb972a0527d640543200bcaa3ac9737650ffda3105787eed24",
      "c572e1c6b5e05e48a9cc766e8c7e0d620dfea4628b2ecb796c13cb98fad68616",
    ]),
  ],
  [
    "1.6.0",
    new Set<string>([
      "6fa36b235cfbb3073dc9c41054e0f65be0588c642262bd786f68323274d9960d",
      "73f4a6bb1f22061589b9fa81fe72eda27345c88a747105d0f4bebbf01ec714b7",
    ]),
  ],
  [
    "1.6.1",
    new Set<string>([
      "bd83dbb07727a36939242cdb5481619905be8761c78c333c9faaf7dc40841fd9",
      "11c09ed5c2b7224fab136d18dbf6518d68f6a781cbb9f27f52914a140485dc13",
    ]),
  ],
  [
    "1.7.0",
    new Set<string>([
      "dca113caa6301908925687ac7643309101cdc7b58e29948a3630025cbfab106e",
      "fc0040b8bf2f262e1373b89dde63df3618283539e6a5762991dca66755791f2e",
    ]),
  ],
  [
    "1.7.1",
    new Set<string>([
      "e1dacaa00f368186d0aa9162d5165cf1d30ad1d62fa65f039d08a64527ebb8a0",
      "44da0895a629c21cdf130b27c40b909cb54a6c09512d93256f85e5ff8ccca2da",
    ]),
  ],
  [
    "1.7.2",
    new Set<string>([
      "74819b71c40c3d0899feeb2f776b810325ec04333c6f40feac4dcc2b8709d7b2",
      "8a4b3fa13372af23df98ff0dc79d7b0651764f288aedf749af909dcd9f016166",
    ]),
  ],
  [
    "1.7.3",
    new Set<string>([
      "57a547a72624ccc901c2f86ab679dfb9dd89fed0104a61de712478f41c450cb8",
      "e8cc6fa58a9548f034ec16006392d8ef70334d1ad77e0bb164aad302715909ee",
    ]),
  ],
]);

export function isManagedWhatsAppImage(tag: unknown, id: unknown) {
  if (typeof tag !== "string" || typeof id !== "string") return false;
  const digest = /^(?:sha256:)?([a-f0-9]{64})$/.exec(id)?.[1];
  if (!digest) return false;

  // RouterOS reports a bare tag for archive imports and may retain the repository for pulls.
  const reference =
    /^(?:(?:docker\.io\/)?alimaster\/(mikrotik-portal-atlas|mikrotik-whatsapp-proxy):)?(latest|\d+\.\d+\.\d+)$/.exec(
      tag,
    );
  if (!reference) return false;
  const [, repository, version] = reference;
  if (repository !== "mikrotik-whatsapp-proxy") {
    if (version === "latest")
      return [...atlasManagedImages.values()].some((digests) => digests.has(digest));
    if (atlasManagedImages.get(version)?.has(digest)) return true;
  }
  return (
    repository !== "mikrotik-portal-atlas" &&
    whatsappManagedImages.get(version)?.has(digest) === true
  );
}
