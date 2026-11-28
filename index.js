/**
 * @format
 */

import { AppRegistry, View } from 'react-native';
import { initLang, IssieAlertHost, LANGUAGE_SETTINGS, loadLanguage, updateUISettings } from '@beitissieshapiro/issie-shared'
import App from './src/App';
import { name as appName } from './app.json';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { semanticColors } from './src/elements';
import { GlobalContext } from './src/global-context.js';
import { MessageBoxProvider } from './src/message';

import FastEncoder from 'react-native-fast-encoder';
import { Platform, Settings as RNSettings } from 'react-native';
import { firebaseLocalInit } from './src/common/firebase';
import { languageMap } from './src/lang.js';
import { Settings } from "./src/new-settings"
import { TEXT_BUTTON } from './src/settings.js';
import { InitCrashCatch } from './src/common/crash-catch';

// Hermes ships TextEncoder/TextDecoder. Only fall back to react-native-fast-encoder when they are
// missing: on RN 0.88 its iOS JSI install fails (it checks NEW_ARCH_ENABLED, the podspec defines
// RCT_NEW_ARCH_ENABLED), so every decode() threw — which broke pdfkit's JPEG (EXIF) parsing and PDF export.
// @ts-ignore
if (typeof global.TextEncoder !== 'function') window.TextEncoder = FastEncoder;
// @ts-ignore
if (typeof global.TextDecoder !== 'function') window.TextDecoder = FastEncoder;


//import * as Sentry from "@sentry/react-native";

// Sentry.init({
//     dsn: "https://00d453107db040999591b45c49a0542a@o4504190127636480.ingest.sentry.io/4504190129668096",
//     // Set tracesSampleRate to 1.0 to capture 100% of transactions for performance monitoring.
//     // We recommend adjusting this value in production.
//     tracesSampleRate: 1.0,
//   });

// const wApp = Sentry.wrap(App);

const IS_DETOX_TEST = Platform.OS === 'ios' && !!(RNSettings.get('IS_DETOX_TEST') || RNSettings.get('e2e'));
if (!IS_DETOX_TEST) {
  firebaseLocalInit();
}

initLang(languageMap, { languageTag: "he", isRTL: true });
loadLanguage(Settings.get(LANGUAGE_SETTINGS.name));
updateUISettings((Settings.get(TEXT_BUTTON.name) || TEXT_BUTTON.yes) == TEXT_BUTTON.yes);

InitCrashCatch();



function SafeAppContainer(props) {
    console.log("props.url", props.url)
    const now = new Date();
    return <GlobalContext.Provider value={{
        url: props.url,
        nativeStartTime: props.nativeStartTime ?? now.getMilliseconds(),
    }}>
        <SafeAreaProvider>
            <SafeApp />
            <IssieAlertHost />
        </SafeAreaProvider>
    </GlobalContext.Provider>;
}




function SafeApp(props) {
    const insets = useSafeAreaInsets();
    return <View style={{
        width: "100%",
        height: "100%",
        direction: "ltr",

        paddingTop: insets.top,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
        backgroundColor: semanticColors.header
    }}>
        <MessageBoxProvider>
            <App insets={insets} />
        </MessageBoxProvider>

    </View>

}

AppRegistry.registerComponent(appName, () => SafeAppContainer);
