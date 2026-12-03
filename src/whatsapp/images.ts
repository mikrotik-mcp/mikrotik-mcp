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

export function isManagedWhatsAppImage(tag: unknown, id: unknown) {
  if (typeof tag !== "string" || typeof id !== "string") return false;
  const version = /^(?:(?:docker\.io\/)?alimaster\/mikrotik-whatsapp-proxy:)?(\d+\.\d+\.\d+)$/.exec(
    tag,
  )?.[1];
  const digest = /^(?:sha256:)?([a-f0-9]{64})$/.exec(id)?.[1];
  return !!version && !!digest && whatsappManagedImages.get(version)?.has(digest) === true;
}
