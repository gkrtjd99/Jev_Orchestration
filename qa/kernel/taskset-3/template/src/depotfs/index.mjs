// Public API of the depotfs subsystem. See README.md.
export { STYLES, isQualified, separatorsOf } from './style.mjs';
export { isRooted, joinPath, longPath, tidyPath } from './tidy.mjs';
export {
  ancestorsOf, buildPath, extensionOf, fileNameOf, folderOf, siblingOf, splitPath, stemOf, withExtension, withNameSuffix,
} from './names.mjs';
export { commonFolder, confine, depthBelow, isInside, locate, relativePath } from './locate.mjs';
export { dropFile, dropFolder, readDropPath } from './dropfolders.mjs';
export { mirrorPath, revisionPath, scanAt, scanLocation } from './archive.mjs';
export { LABEL_FORMATS, searchCandidates, searchFolders, searchPath, spoolFile, spoolJob } from './spool.mjs';
export { fromMappedDrive, samePlace, sharePath, startOf, toMappedDrive } from './shares.mjs';
export { hostPath, toPosixStyle, toWindowsStyle, workstationPath } from './convert.mjs';
export { fileLink, isLinkInside, linkName, linkPath, relink } from './links.mjs';
export { matchesPattern, routeFile, selectPaths } from './patterns.mjs';
export { countByExtension, groupByFolder, pathSegments, sortPaths, uniquePaths } from './listing.mjs';
