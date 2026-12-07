const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {
    resolver: {
        useWatchman: !process.env.CI,
        // zod 4 publishes its ES-module build under the "import" condition, and that build
        // uses `export * as`, which Metro does not transform inside node_modules. Load
        // zod's CommonJS build instead (what `require` resolves to).
        resolveRequest: (context, moduleName, platform) =>
            moduleName === 'zod'
                ? {type: 'sourceFile', filePath: require.resolve('zod')}
                : context.resolveRequest(context, moduleName, platform),
    },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
