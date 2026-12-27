import type {
  AppDataModel,
  AppThemePackage,
  GeneratedScreen,
  PlannedScreen,
  WorkspaceProjectFile,
} from '@/lib/project-agent-types';

export type GeneratedAppBackendConfig = {
  projectId: string;
  apiBaseUrl: string;
  authUrl: string;
  authPublishableKey: string;
  dataModel: AppDataModel;
};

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

function buildAppSource(screens: PlannedScreen[], backend?: GeneratedAppBackendConfig) {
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
    ...(backend ? [
      "import { CloudHikeAuthProvider, useAppAuth } from './auth/AuthProvider';",
      "import { CloudHikeAuthScreen } from './auth/AuthScreen';",
    ] : []),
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
    backend
      ? '  return <ThemeProvider><CloudHikeAuthProvider><AppDataProvider><AppNavigator /></AppDataProvider></CloudHikeAuthProvider></ThemeProvider>;'
      : '  return <ThemeProvider><AppDataProvider><AppNavigator /></AppDataProvider></ThemeProvider>;',
    '}',
    '',
    'function AppNavigator() {',
    `  const [screenStack, setScreenStack] = useState<ScreenId[]>([${firstScreenId}]);`,
    '  const [missingScreen, setMissingScreen] = useState<string | null>(null);',
    '  const { theme } = useAppTheme();',
    ...(backend ? ['  const { user, isLoading } = useAppAuth();'] : []),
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
    ...(backend ? [
      '  if (isLoading) {',
      '    return <SafeAreaView style={{ flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: theme.colors.background }}><Text style={{ color: theme.colors.textMuted }}>Checking your account…</Text></SafeAreaView>;',
      '  }',
      '  if (!user) return <CloudHikeAuthScreen />;',
      '',
    ] : []),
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

function buildDataProviderSource(backend?: GeneratedAppBackendConfig) {
  if (backend) {
    const runtimeConfig = JSON.stringify({
      projectId: backend.projectId,
      apiBaseUrl: backend.apiBaseUrl,
      tables: backend.dataModel.tables.map((table) => table.id),
    }, null, 2);
    return [
      "import { createContext, useContext, useMemo, type PropsWithChildren } from 'react';",
      "import { useAppAuth } from '../auth/AuthProvider';",
      "import type { AppDataTableId, AppDataValue } from './schema';",
      '',
      `const backendConfig = ${runtimeConfig} as const;`,
      'const knownTables = new Set<string>(backendConfig.tables);',
      'export interface AppDataStore {',
      '  get<K extends AppDataTableId>(collection: K, id: string): Promise<AppDataValue<K> | null>;',
      '  list<K extends AppDataTableId>(collection: K): Promise<Array<{ id: string; value: AppDataValue<K> }>>;',
      '  set<K extends AppDataTableId>(collection: K, id: string, value: AppDataValue<K>): Promise<void>;',
      '  remove(collection: AppDataTableId, id: string): Promise<void>;',
      '}',
      '',
      'class CloudHikeDataStore implements AppDataStore {',
      '  constructor(private readonly accessToken: string | null) {}',
      '  private async request<T>(collection: AppDataTableId, method: string, id?: string, value?: unknown): Promise<T> {',
      '    if (!knownTables.has(collection)) throw new Error(`Unknown app data table: ${collection}`);',
      '    if (!this.accessToken) throw new Error("Sign in to access app data.");',
      '    const base = `${backendConfig.apiBaseUrl}/api/runtime/${encodeURIComponent(backendConfig.projectId)}/data/${encodeURIComponent(collection)}`;',
      '    const url = id === undefined ? base : `${base}?id=${encodeURIComponent(id)}`;',
      '    const response = await fetch(url, {',
      '      method,',
      '      headers: { authorization: `Bearer ${this.accessToken}`, ...(value === undefined ? {} : { "content-type": "application/json" }) },',
      '      body: value === undefined ? undefined : JSON.stringify({ id, value }),',
      '    });',
      '    const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;',
      '    if (!response.ok || payload === null) throw new Error(payload?.error || "App data request failed.");',
      '    return payload;',
      '  }',
      '  async get<K extends AppDataTableId>(collection: K, id: string): Promise<AppDataValue<K> | null> {',
      '    const response = await this.request<{ record: { value: AppDataValue<K> } | null }>(collection, "GET", id);',
      '    return response.record?.value ?? null;',
      '  }',
      '  async list<K extends AppDataTableId>(collection: K): Promise<Array<{ id: string; value: AppDataValue<K> }>> {',
      '    const response = await this.request<{ records: Array<{ id: string; value: AppDataValue<K> }> }>(collection, "GET");',
      '    return response.records;',
      '  }',
      '  async set<K extends AppDataTableId>(collection: K, id: string, value: AppDataValue<K>): Promise<void> {',
      '    await this.request(collection, "PUT", id, value);',
      '  }',
      '  async remove(collection: AppDataTableId, id: string): Promise<void> {',
      '    await this.request(collection, "DELETE", id);',
      '  }',
      '}',
      '',
      'const AppDataContext = createContext<AppDataStore | null>(null);',
      'export function AppDataProvider({ children }: PropsWithChildren) {',
      '  const { accessToken } = useAppAuth();',
      '  const store = useMemo(() => new CloudHikeDataStore(accessToken), [accessToken]);',
      '  return <AppDataContext.Provider value={store}>{children}</AppDataContext.Provider>;',
      '}',
      'export function useAppData() {',
      '  const value = useContext(AppDataContext);',
      '  if (!value) throw new Error("useAppData must be used inside AppDataProvider.");',
      '  return value;',
      '}',
    ].join('\n');
  }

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
    '// Local development keeps the same collection API while CloudHike is not connected.',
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

function buildCloudHikeAuthProviderSource(backend: GeneratedAppBackendConfig) {
  const authConfig = JSON.stringify({
    authUrl: backend.authUrl,
    publishableKey: backend.authPublishableKey,
  }, null, 2);
  return [
    "import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';",
    "import * as SecureStore from 'expo-secure-store';",
    '',
    `const authConfig = ${authConfig} as const;`,
    `const tokenKey = ${JSON.stringify(`appforge:${backend.projectId}:auth-token`)};`,
    'export type CloudHikeAppUser = { id: string; email: string; name: string };',
    'type AuthValue = { accessToken: string | null; user: CloudHikeAppUser | null; isLoading: boolean; error: string; signIn: (email: string, password: string) => Promise<void>; signUp: (name: string, email: string, password: string) => Promise<void>; signOut: () => Promise<void> };',
    'const AuthContext = createContext<AuthValue | null>(null);',
    '',
    'function getUser(payload: unknown): CloudHikeAppUser | null {',
    '  if (!payload || typeof payload !== "object") return null;',
    '  const data = payload as Record<string, unknown>;',
    '  const nested = data.data && typeof data.data === "object" ? data.data as Record<string, unknown> : data;',
    '  const candidate = nested.user && typeof nested.user === "object" ? nested.user as Record<string, unknown> : nested;',
    '  if (typeof candidate.id !== "string" || typeof candidate.email !== "string") return null;',
    '  return { id: candidate.id, email: candidate.email, name: typeof candidate.name === "string" ? candidate.name : candidate.email.split("@")[0] };',
    '}',
    '',
    'async function readPayload(response: Response) {',
    '  const payload = await response.json().catch(() => null) as (Record<string, unknown> & { message?: string; error?: string }) | null;',
    '  if (!response.ok) throw new Error(payload?.message || payload?.error || "CloudHike Auth request failed.");',
    '  if (!payload) throw new Error("CloudHike Auth returned an unreadable response.");',
    '  return payload;',
    '}',
    '',
    'async function readSession(token: string) {',
    '  const response = await fetch(`${authConfig.authUrl.replace(/\\/+$/, "")}/get-session`, { headers: { "x-api-key": authConfig.publishableKey, authorization: `Bearer ${token}` } });',
    '  if (response.status === 401 || response.status === 403) return null;',
    '  return getUser(await readPayload(response));',
    '}',
    '',
    'export function CloudHikeAuthProvider({ children }: PropsWithChildren) {',
    '  const [accessToken, setAccessToken] = useState<string | null>(null);',
    '  const [user, setUser] = useState<CloudHikeAppUser | null>(null);',
    '  const [isLoading, setIsLoading] = useState(true);',
    '  const [error, setError] = useState("");',
    '  useEffect(() => {',
    '    let active = true;',
    '    async function restoreSession() {',
    '      try {',
    '        const token = await SecureStore.getItemAsync(tokenKey);',
    '        if (!token) return;',
    '        const sessionUser = await readSession(token);',
    '        if (!sessionUser) { await SecureStore.deleteItemAsync(tokenKey); return; }',
    '        if (active) { setAccessToken(token); setUser(sessionUser); }',
    '      } catch (cause) {',
    '        if (active) setError(cause instanceof Error ? cause.message : "Could not restore your CloudHike session.");',
    '      } finally {',
    '        if (active) setIsLoading(false);',
    '      }',
    '    }',
    '    void restoreSession();',
    '    return () => { active = false; };',
    '  }, []);',
    '  const authenticate = useCallback(async (path: "sign-in/email" | "sign-up/email", body: Record<string, string>) => {',
    '    setError("");',
    '    const response = await fetch(`${authConfig.authUrl.replace(/\\/+$/, "")}/${path}`, {',
    '      method: "POST",',
    '      headers: { "content-type": "application/json", "x-api-key": authConfig.publishableKey },',
    '      body: JSON.stringify(body),',
    '    });',
    '    const payload = await readPayload(response);',
    '    const token = typeof payload.token === "string" ? payload.token : "";',
    '    const nextUser = getUser(payload);',
    '    if (token.length < 16 || !nextUser) throw new Error("CloudHike Auth returned an invalid session.");',
    '    await SecureStore.setItemAsync(tokenKey, token);',
    '    setAccessToken(token);',
    '    setUser(nextUser);',
    '  }, []);',
    '  const signIn = useCallback((email: string, password: string) => authenticate("sign-in/email", { email, password }), [authenticate]);',
    '  const signUp = useCallback((name: string, email: string, password: string) => authenticate("sign-up/email", { name, email, password }), [authenticate]);',
    '  const signOut = useCallback(async () => {',
    '    setError("");',
    '    await SecureStore.deleteItemAsync(tokenKey);',
    '    setAccessToken(null);',
    '    setUser(null);',
    '  }, []);',
    '  const value = useMemo(() => ({ accessToken, user, isLoading, error, signIn, signUp, signOut }), [accessToken, user, isLoading, error, signIn, signUp, signOut]);',
    '  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;',
    '}',
    '',
    'export function useAppAuth() {',
    '  const value = useContext(AuthContext);',
    '  if (!value) throw new Error("useAppAuth must be used inside CloudHikeAuthProvider.");',
    '  return value;',
    '}',
  ].join('\n');
}

function buildCloudHikeAuthScreenSource() {
  return [
    "import { useState } from 'react';",
    "import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';",
    "import { useAppAuth } from './AuthProvider';",
    "import { useAppTheme } from '../theme';",
    '',
    'export function CloudHikeAuthScreen() {',
    '  const { theme } = useAppTheme();',
    '  const { signIn, signUp, error: sessionError } = useAppAuth();',
    '  const [isSignUp, setIsSignUp] = useState(false);',
    '  const [name, setName] = useState("");',
    '  const [email, setEmail] = useState("");',
    '  const [password, setPassword] = useState("");',
    '  const [error, setError] = useState("");',
    '  const [busy, setBusy] = useState(false);',
    '  async function submit() {',
    '    setError(""); setBusy(true);',
    '    try {',
    '      if (isSignUp) await signUp(name.trim(), email.trim().toLowerCase(), password);',
    '      else await signIn(email.trim().toLowerCase(), password);',
    '    } catch (cause) { setError(cause instanceof Error ? cause.message : "Authentication failed."); }',
    '    finally { setBusy(false); }',
    '  }',
    '  const inputStyle = { width: "100%" as const, minHeight: 48, marginTop: 10, paddingHorizontal: 14, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 12, color: theme.colors.text, backgroundColor: theme.colors.surface, fontSize: 15 };',
    '  const buttonStyle = { minHeight: 48, marginTop: 18, justifyContent: "center" as const, alignItems: "center" as const, borderRadius: 12, backgroundColor: theme.colors.primary, opacity: busy ? 0.65 : 1 };',
    '  return (',
    '    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: theme.colors.background }}>',
    '      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24 }} keyboardShouldPersistTaps="handled">',
    '        <View style={{ width: "100%", maxWidth: 420, alignSelf: "center", padding: 22, borderRadius: 20, backgroundColor: theme.colors.surface }}>',
    '          <Text style={{ color: theme.colors.primary, fontSize: 13, fontWeight: "700", letterSpacing: 1 }}>WELCOME</Text>',
    '          <Text style={{ marginTop: 9, color: theme.colors.text, fontSize: 27, fontWeight: "700" }}>{isSignUp ? "Create your account" : "Sign in to continue"}</Text>',
    '          <Text style={{ marginTop: 7, color: theme.colors.textMuted, fontSize: 14, lineHeight: 21 }}>Your data is private to your account and stored in its own app tables.</Text>',
    '          {(error || sessionError) ? <Text accessibilityRole="alert" style={{ marginTop: 12, color: theme.colors.danger }}>{error || sessionError}</Text> : null}',
    '          {isSignUp ? <TextInput accessibilityLabel="Name" autoCapitalize="words" onChangeText={setName} placeholder="Name" placeholderTextColor={theme.colors.textMuted} style={inputStyle} value={name} /> : null}',
    '          <TextInput accessibilityLabel="Email" autoCapitalize="none" autoComplete="email" keyboardType="email-address" onChangeText={setEmail} placeholder="Email address" placeholderTextColor={theme.colors.textMuted} style={inputStyle} value={email} />',
    '          <TextInput accessibilityLabel="Password" autoComplete={isSignUp ? "new-password" : "current-password"} onChangeText={setPassword} placeholder="Password" placeholderTextColor={theme.colors.textMuted} secureTextEntry style={inputStyle} value={password} />',
    '          <Pressable accessibilityRole="button" disabled={busy} onPress={() => void submit()} style={buttonStyle}><Text style={{ color: theme.colors.onPrimary, fontSize: 15, fontWeight: "700" }}>{busy ? "Please wait…" : isSignUp ? "Create account" : "Sign in"}</Text></Pressable>',
    '          <Pressable accessibilityRole="button" disabled={busy} onPress={() => { setIsSignUp((value) => !value); setError(""); }} style={{ alignItems: "center", paddingVertical: 16 }}><Text style={{ color: theme.colors.primary, fontSize: 14 }}>{isSignUp ? "Already have an account? Sign in" : "New here? Create an account"}</Text></Pressable>',
    '        </View>',
    '      </ScrollView>',
    '    </KeyboardAvoidingView>',
    '  );',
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

function buildDataSchemaSource(dataModel: AppDataModel) {
  const tables = JSON.stringify(dataModel.tables, null, 2);
  const ids = JSON.stringify(dataModel.tables.map((table) => table.id), null, 2);
  const typesByField: Record<string, string> = {
    text: 'string',
    integer: 'number',
    decimal: 'number',
    boolean: 'boolean',
    date: 'string',
    timestamp: 'string',
  };
  const recordTypes = dataModel.tables.map((table) => {
    const typeName = table.id.split('_').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');
    const properties = table.fields.map((field) => (
      `  ${field.name}${field.required ? '' : '?'}: ${typesByField[field.type]}${field.required ? '' : ' | null'};`
    ));
    return `export type ${typeName}Record = {\n${properties.join('\n')}\n};`;
  });
  const map = dataModel.tables.map((table) => {
    const typeName = table.id.split('_').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');
    return `  ${JSON.stringify(table.id)}: ${typeName}Record;`;
  });
  return [
    `export const appDataTables = ${tables} as const;`,
    `export const appDataTableIds = ${ids} as const;`,
    'export type AppDataTableId = (typeof appDataTableIds)[number];',
    ...recordTypes,
    'export type AppDataRecordMap = {',
    ...map,
    '};',
    'export type AppDataValue<K extends AppDataTableId> = AppDataRecordMap[K];',
  ].join('\n');
}

export function buildWorkspaceProjectFiles(
  screens: PlannedScreen[],
  generatedScreens: GeneratedScreen[],
  themePackage: AppThemePackage,
  projectTitle: string,
  backend?: GeneratedAppBackendConfig,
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
      content: buildAppSource(screens, backend),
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
          ...(backend ? { plugins: ['expo-secure-store'] } : {}),
        },
      }, null, 2),
    },
    ...(backend ? [
      { path: 'auth', name: 'auth', type: 'folder' as const, depth: 0 },
      {
        path: 'auth/AuthProvider.tsx',
        name: 'AuthProvider.tsx',
        type: 'tsx' as const,
        depth: 1,
        content: buildCloudHikeAuthProviderSource(backend),
      },
      {
        path: 'auth/AuthScreen.tsx',
        name: 'AuthScreen.tsx',
        type: 'tsx' as const,
        depth: 1,
        content: buildCloudHikeAuthScreenSource(),
      },
    ] : []),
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
    ...(backend ? [{
      path: 'data/schema.ts',
      name: 'schema.ts',
      type: 'ts' as const,
      depth: 1,
      content: buildDataSchemaSource(backend.dataModel),
    }] : []),
    {
      path: 'data/AppDataProvider.tsx',
      name: 'AppDataProvider.tsx',
      type: 'tsx',
      depth: 1,
      content: buildDataProviderSource(backend),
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
          ...(backend ? { 'expo-secure-store': '~15.0.8' } : { '@react-native-async-storage/async-storage': '^2.2.0' }),
          expo: '~54.0.0',
          react: '19.1.0',
          'react-native': '0.81.5',
        },
      }, null, 2),
    },
  ];
}
