// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require("expo/metro-config");
const fs = require("fs");
const path = require("path");

// Find the project and workspace directories
// eslint-disable-next-line no-undef
const projectRoot = __dirname;

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(projectRoot);

// When enabled, the optional code below will allow Metro to resolve
// and bundle source files with TV-specific extensions
// (e.g., *.ios.tv.tsx, *.android.tv.tsx, *.tv.tsx)
//
// Metro will still resolve source files with standard extensions
// as usual if TV-specific files are not found for a module.
//
// if (process.env?.EXPO_TV === '1') {
//   const originalSourceExts = config.resolver.sourceExts;
//   const tvSourceExts = [
//     ...originalSourceExts.map((e) => `tv.${e}`),
//     ...originalSourceExts,
//   ];
//   config.resolver.sourceExts = tvSourceExts;
// }

// 仅当上两级确实是 monorepo 根目录时才将其加入监听；
// 否则独立检出时会错误地把整个磁盘根目录（例如 E:\）加入 watchFolders。
const candidateMonorepoRoot = path.resolve(projectRoot, "../..");
const isMonorepoRoot =
  candidateMonorepoRoot !== path.dirname(projectRoot) &&
  (fs.existsSync(path.join(candidateMonorepoRoot, "package.json")) ||
    fs.existsSync(path.join(candidateMonorepoRoot, "node_modules")));

// 1. Watch project files (and monorepo root only when it exists)
config.watchFolders = isMonorepoRoot
  ? [projectRoot, candidateMonorepoRoot]
  : [projectRoot];
// 2. Let Metro know where to resolve packages and in what order
config.resolver.nodeModulesPaths = isMonorepoRoot
  ? [
      path.resolve(projectRoot, "node_modules"),
      path.resolve(candidateMonorepoRoot, "node_modules"),
    ]
  : [path.resolve(projectRoot, "node_modules")];
config.resolver.disableHierarchicalLookup = true;

module.exports = config;
