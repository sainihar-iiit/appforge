import type {
  AppThemePackage,
  GeneratedScreen,
  PlannedScreen,
  WorkspaceProjectFile,
} from '@/lib/project-agent-types';

function appSlug(projectTitle: string) {
  return projectTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'appforge-app';
}

function screenComponentName(screenId: string) {
  return `Screen_${screenId.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('')}`;
}

function buildPendingScreenSource(screen: PlannedScreen) {
  return [
    "import { Pressable, ScrollView, Text, View } from 'react-native';",
    "import type { AppScreenProps } from '../types';",
    "import { useAppTheme } from '../theme';",
    '',
    `export default function ${screenComponentName(screen.id)}({ onBack }: AppScreenProps) {`,
    `  const screenName = ${JSON.stringify(screen.name)};`,
    '  const { theme } = useAppTheme();',
    '  return (',
    '    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24 }}>',
    '      <View style={{ gap: 12 }}>',
    '        <Text style={{ color: theme.colors.text, fontSize: 24, fontWeight: "700" }}>{screenName}</Text>',
    '        <Text style={{ color: theme.colors.textMuted }}>This screen is planned and will be available after generation finishes.</Text>',
    '        <Pressable accessibilityRole="button" onPress={onBack} style={{ paddingVertical: 12 }}>',
    '          <Text style={{ color: theme.colors.primary, fontWeight: "600" }}>Go back</Text>',
    '        </Pressable>',
    '      </View>',
    '    </ScrollView>',
    '  );',
    '}',
  ].join('\n');
}

function buildAppSource(screens: PlannedScreen[]) {
  if (!screens.length) {
    return [
      "import { Text, View } from 'react-native';",
      '',
      'export default function App() {',
      "  return <View><Text>Generate a screen plan to build your app.</Text></View>;",
      '}',
    ].join('\n');
  }

  const importLines = screens.map((screen) => `import ${screenComponentName(screen.id)} from './screens/${screen.id}';`);
  const registryLines = screens.map((screen) => `  '${screen.id}': ${screenComponentName(screen.id)},`);
  const firstScreenId = JSON.stringify(screens[0].id);
  const firstScreenName = JSON.stringify(screens[0].name);
  return [
    "import { useEffect, useState } from 'react';",
    "import { BackHandler, Pressable, SafeAreaView, Text, View } from 'react-native';",
    "import { AppDataProvider } from './data/AppDataProvider';",
    "import { ThemeProvider, useAppTheme } from './theme';",
    ...importLines,
    '',
    'const screenRegistry = {',
    ...registryLines,
    '} as const;',
    'type ScreenId = keyof typeof screenRegistry;',
    'const isScreenId = (value: string): value is ScreenId => Object.prototype.hasOwnProperty.call(screenRegistry, value);',
    `const firstScreenName = ${firstScreenName};`,
    '',
    'export default function App() {',
    '  return <ThemeProvider><AppDataProvider><AppNavigator /></AppDataProvider></ThemeProvider>;',
    '}',
    '',
    'function AppNavigator() {',
    `  const [screenStack, setScreenStack] = useState<ScreenId[]>([${firstScreenId}]);`,
    '  const [missingScreen, setMissingScreen] = useState<string | null>(null);',
    '  const { theme } = useAppTheme();',
    '  const activeScreenId = screenStack[screenStack.length - 1];',
    '  const ActiveScreen = screenRegistry[activeScreenId];',
    '',
    '  const goBack = () => {',
    '    if (missingScreen) { setMissingScreen(null); return; }',
    '    setScreenStack((current) => current.length > 1 ? current.slice(0, -1) : current);',
    '  };',
    '',
    '  const navigate = (target: string) => {',
    '    if (!isScreenId(target)) { setMissingScreen(target); return; }',
    '    setMissingScreen(null);',
    '    setScreenStack((current) => [...current, target]);',
    '  };',
    '',
    '  useEffect(() => {',
    '    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {',
    '      if (missingScreen || screenStack.length > 1) { goBack(); return true; }',
    '      return false;',
    '    });',
    '    return () => subscription.remove();',
    '  }, [missingScreen, screenStack.length]);',
    '',
    '  if (missingScreen) {',
    '    return (',
    '      <SafeAreaView style={{ flex: 1, justifyContent: "center", padding: 24, backgroundColor: theme.colors.background }}>',
    '        <View accessibilityRole="alert">',
    '          <Text style={{ color: theme.colors.text, fontSize: 20, fontWeight: "700" }}>Screen unavailable</Text>',
    '          <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>“{missingScreen}” is not included in this build.</Text>',
    `          <Pressable accessibilityRole="button" onPress={() => { setMissingScreen(null); setScreenStack([${firstScreenId}]); }} style={{ marginTop: 18 }}>`,
    '            <Text style={{ color: theme.colors.primary }}>Go to {firstScreenName}</Text>',
    '          </Pressable>',
    '        </View>',
    '      </SafeAreaView>',
    '    );',
    '  }',
    '',
    '  return (',
    '    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>',
    '      <ActiveScreen onNavigate={navigate} onBack={goBack} />',
    '    </SafeAreaView>',
    '  );',
    '}',
  ].join('\n');
}

function buildThemeSource(themePackage: AppThemePackage) {
  return [
    "import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';",
    '',
    `export const themePackage = ${JSON.stringify(themePackage, null, 2)} as const;`,
    'export type AppTheme = (typeof themePackage.themes)[number];',
    'type ThemeContextValue = { theme: AppTheme; themeId: string; themes: readonly AppTheme[]; setThemeId: (id: string) => void };',
    'const ThemeContext = createContext<ThemeContextValue | null>(null);',
    '',
    'export function ThemeProvider({ children }: { children: ReactNode }) {',
    '  const [themeId, setThemeId] = useState<string>(themePackage.defaultThemeId);',
    '  const theme = useMemo(() => themePackage.themes.find((item) => item.id === themeId) ?? themePackage.themes[0], [themeId]);',
    '  const value = useMemo(() => ({',
    '    theme,',
    '    themeId: theme.id,',
    '    themes: themePackage.themes,',
    '    setThemeId: (id: string) => { if (themePackage.themes.some((item) => item.id === id)) setThemeId(id); },',
    '  }), [theme]);',
    '  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;',
    '}',
    '',
    'export function useAppTheme() {',
    "  const value = useContext(ThemeContext);",
    "  if (!value) throw new Error('useAppTheme must be used inside ThemeProvider.');",
    '  return value;',
    '}',
  ].join('\n');
}

function buildDataProviderSource() {
  return [
    "import AsyncStorage from '@react-native-async-storage/async-storage';",
    "import { createContext, useContext, type PropsWithChildren } from 'react';",
    '',
    'export interface AppDataStore {',
    '  get<T>(collection: string, id: string): Promise<T | null>;',
    '  list<T>(collection: string): Promise<Array<{ id: string; value: T }>>;',
    '  set<T>(collection: string, id: string, value: T): Promise<void>;',
    '  remove(collection: string, id: string): Promise<void>;',
    '}',
    '',
    'export const DEFAULT_BACKEND_PROVIDER = "cloudhike" as const;',
    'export const ACTIVE_STORAGE_ADAPTER = "local-async-storage" as const;',
    '',
    'class LocalStorageDataStore implements AppDataStore {',
    '  private key(collection: string, id: string) {',
    '    return `appforge:${encodeURIComponent(collection)}:${encodeURIComponent(id)}`;',
    '  }',
    '  async get<T>(collection: string, id: string): Promise<T | null> {',
    '    const key = this.key(collection, id);',
    '    const stored = await AsyncStorage.getItem(key);',
    '    return stored === null ? null : JSON.parse(stored) as T;',
    '  }',
    '  async list<T>(collection: string): Promise<Array<{ id: string; value: T }>> {',
    '    const prefix = `appforge:${encodeURIComponent(collection)}:`;',
    '    const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(prefix));',
    '    const entries = await AsyncStorage.multiGet(keys);',
    '    return entries.flatMap(([key, stored]) => stored === null ? [] : [{ id: decodeURIComponent(key.slice(prefix.length)), value: JSON.parse(stored) as T }]);',
    '  }',
    '  async set<T>(collection: string, id: string, value: T): Promise<void> {',
    '    const serialized = JSON.stringify(value);',
    '    if (typeof serialized !== "string") throw new Error("App data must be JSON serializable.");',
    '    await AsyncStorage.setItem(this.key(collection, id), serialized);',
    '  }',
    '  async remove(collection: string, id: string): Promise<void> {',
    '    await AsyncStorage.removeItem(this.key(collection, id));',
    '  }',
    '}',
    '',
    '// Replace this adapter with CloudHikeDataStore when CloudHike is connected; collection calls stay unchanged.',
    'const activeDataStore: AppDataStore = new LocalStorageDataStore();',
    'const AppDataContext = createContext<AppDataStore>(activeDataStore);',
    '',
    'export function AppDataProvider({ children }: PropsWithChildren) {',
    '  return <AppDataContext.Provider value={activeDataStore}>{children}</AppDataContext.Provider>;',
    '}',
    '',
    'export function useAppData() {',
    '  return useContext(AppDataContext);',
    '}',
  ].join('\n');
}

function buildEditableManifest(generatedScreens: GeneratedScreen[]) {
  const manifest = Object.fromEntries(generatedScreens.map((screen) => [
    screen.id,
    (screen.editableElements ?? []).map((element) => ({
      testID: `${screen.id}.${element.id}`,
      label: element.label,
      elementType: element.elementType,
    })),
  ]));
  return `export const editableElements = ${JSON.stringify(manifest, null, 2)} as const;\n`;
}

export function buildWorkspaceProjectFiles(
  screens: PlannedScreen[],
  generatedScreens: GeneratedScreen[],
  themePackage: AppThemePackage,
  projectTitle: string,
): WorkspaceProjectFile[] {
  const generatedById = new Map(generatedScreens.map((screen) => [screen.id, screen]));
  const screenFiles: WorkspaceProjectFile[] = screens.map((screen) => {
    const generatedScreen = generatedById.get(screen.id);
    return {
      path: `screens/${screen.id}.tsx`,
      name: `${screen.id}.tsx`,
      type: 'tsx',
      depth: 1,
      screenId: screen.id,
      content: generatedScreen?.componentCode ?? buildPendingScreenSource(screen),
    };
  });
  const expoName = projectTitle.trim() || 'AppForge App';

  return [
    {
      path: 'App.tsx',
      name: 'App.tsx',
      type: 'tsx',
      depth: 0,
      content: buildAppSource(screens),
    },
    {
      path: 'app.json',
      name: 'app.json',
      type: 'json',
      depth: 0,
      content: JSON.stringify({
        expo: {
          name: expoName,
          slug: appSlug(expoName),
          version: '1.0.0',
          orientation: 'portrait',
          userInterfaceStyle: 'automatic',
          platforms: ['ios', 'android'],
        },
      }, null, 2),
    },
    { path: 'screens', name: 'screens', type: 'folder', depth: 0 },
    ...screenFiles,
    {
      path: 'screens/editable-elements.ts',
      name: 'editable-elements.ts',
      type: 'ts',
      depth: 1,
      content: buildEditableManifest(generatedScreens),
    },
    { path: 'data', name: 'data', type: 'folder', depth: 0 },
    {
      path: 'data/AppDataProvider.tsx',
      name: 'AppDataProvider.tsx',
      type: 'tsx',
      depth: 1,
      content: buildDataProviderSource(),
    },
    {
      path: 'theme.ts',
      name: 'theme.ts',
      type: 'ts',
      depth: 0,
      content: buildThemeSource(themePackage),
    },
    {
      path: 'types.ts',
      name: 'types.ts',
      type: 'ts',
      depth: 0,
      content: [
        'export type AppScreenProps = {',
        '  onNavigate: (screenId: string) => void;',
        '  onBack: () => void;',
        '};',
      ].join('\n'),
    },
    {
      path: 'package.json',
      name: 'package.json',
      type: 'json',
      depth: 0,
      content: JSON.stringify({
        name: appSlug(expoName),
        version: '1.0.0',
        private: true,
        main: 'node_modules/expo/AppEntry.js',
        scripts: { start: 'expo start', android: 'expo start --android', ios: 'expo start --ios' },
        dependencies: {
          '@react-native-async-storage/async-storage': '^2.2.0',
          expo: '~54.0.0',
          react: '19.1.0',
          'react-native': '0.81.5',
        },
      }, null, 2),
    },
  ];
}
