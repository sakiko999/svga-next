export enum Version {
  VERSION_1 = 1,
  VERSION_2 = 2,
}

export function getVersion(dataHeader: Uint8Array): Version {
  return dataHeader[0] === 80 &&
    dataHeader[1] === 75 &&
    dataHeader[2] === 3 &&
    dataHeader[3] === 4
    ? Version.VERSION_1
    : Version.VERSION_2
}
