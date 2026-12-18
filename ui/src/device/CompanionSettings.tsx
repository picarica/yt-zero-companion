import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ExternalLink, RefreshCw, Server } from "lucide-react";
import { api, type DownloadConfigResponse } from "../api";
import Popconfirm from "../components/Popconfirm";
import { SidebarNavEditor } from "../components/settings/SettingsEditors";
import { SettingsSearch } from "../components/settings/SettingsSearch";
import { Alert, Button, ButtonAnchor, ButtonLink, Divider, Input, PageHeader, SectionHeader, SettingRow, SettingsNav, SettingsSection, Slider, Switch, Text } from "../components/ui";
import { useI18n } from "../i18n";
import { useDocumentTitle } from "../useDocumentTitle";
import { currentOwner, fileSize, refreshMirror, syncLibrary, useLibrary, useMirror } from "./library";
import { send } from "./native";
import { changePreference, cleanupLabel, defaultTabs, destinations, interfaceSizes, maxCleanupHours, maxTabs, syncIntervals, usePreferences, watchedCleanupHours, type Preferences, type Tab } from "./preferences";
import { phoneSettings, phoneSearchEntries, phoneView } from "./settingsModel";
import { tabIcons } from "./tabIcons";
import "../pages/SettingsPage.css";
import "../components/DownloadConfiguration.css";

const tabItems = (Object.keys(destinations) as Tab[]).map(to => ({ to, label: destinations[to], icon: tabIcons[to] }));

function BottomBar({ tabs }: { tabs: Tab[] }) {
  const { t } = useI18n();
  const hidden = tabItems.filter(item => !tabs.includes(item.to));
  return <>
    <Divider />
    <SectionHeader level={3} title={t("itemOrder")} description={`Choose up to ${maxTabs} bottom tabs. Drag or use the arrows to reorder them.`}
      actions={<Popconfirm message={t("resetOrderConfirm")} onConfirm={() => changePreference({ tabs: defaultTabs })}>
        <Button>{t("resetOrder")}</Button>
      </Popconfirm>} />
    <SidebarNavEditor items={tabItems} visibleLimit={maxTabs}
      value={[...tabs.map(key => ({ key, hidden: false })), ...hidden.map(item => ({ key: item.to, hidden: true }))]}
      onChange={next => changePreference({ tabs: next.filter(item => !item.hidden).map(item => item.key as Tab) })} />
  </>;
}

function PhoneCleanup({ offline, prefs }: { offline: boolean; prefs: Preferences }) {
  const { t } = useI18n();
  const { cleanupHours: hours, useServerCleanup } = prefs;
  const [settings, setSettings] = useState<DownloadConfigResponse["settings"]>();
  const [draft, setDraft] = useState<string>();
  useEffect(() => {
    if (offline) return;
    let active = true;
    void api.downloadConfig().then(data => { if (active) setSettings(data.settings); }).catch(() => {});
    return () => { active = false; };
  }, [offline]);
  const serverHours = settings && watchedCleanupHours(settings, { ...prefs, useServerCleanup: true });
  const change = (cleanupHours: number) => changePreference({ cleanupHours });
  const label = phoneSettings.cleanupHours.label;
  return <SettingsSection title={t("Storage and cleanup")} description="Remove watched copies, including manual saves, during online sync. Server protections apply. Server files are never removed.">
    {serverHours === 0 && <Alert>Watched cleanup is off in Downloads → Configuration.</Alert>}
    <SettingRow label={phoneSettings.useServerCleanup.label} description={useServerCleanup
      ? serverHours == null ? "Checked on the next online sync." : cleanupLabel(serverHours)
      : "Only the delay is different on this phone."}>
      <Switch ariaLabel={phoneSettings.useServerCleanup.label} checked={useServerCleanup} onCheckedChange={value => changePreference({ useServerCleanup: value })} />
    </SettingRow>
    {!useServerCleanup && <SettingRow label={label} htmlFor="cleanup-hours" description="Hours to keep watched phone copies. 0 = Never.">
      <div className="dl-config-slider">
        <Slider id="cleanup-hours" min={0} max={maxCleanupHours} step={1} value={hours} aria-valuetext={cleanupLabel(hours)} onChange={change} />
        <Input aria-label={`${label} · ${t("numeric value")}`} type="number" inputMode="numeric" min={0} max={maxCleanupHours} step={1}
          value={draft ?? hours} onChange={event => setDraft(event.target.value)} onBlur={event => {
            if (event.target.value && event.target.validity.valid) change(event.target.valueAsNumber);
            setDraft(undefined);
          }} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
      </div>
      <Text as="span" size="sm" tone="secondary"><output htmlFor="cleanup-hours">{cleanupLabel(hours)}</output></Text>
    </SettingRow>}
  </SettingsSection>;
}

function SyncStatus({ offline }: { offline: boolean }) {
  const mirror = useMirror();
  const items = useLibrary();
  const pending = items.filter(e => e.pending).length;
  const [requested, setRequested] = useState(false);
  return <SettingsSection title="Server" description={`${mirror.count} subscriptions · ${fileSize(items.reduce((sum, item) => sum + (item.bytes || 0), 0))} on phone`}>
    {mirror.restricted && <Alert variant="warning">Android restricts background use. Allow background usage in App info → Battery.</Alert>}
    {mirror.error && <Alert variant="danger">{mirror.error}</Alert>}
    {pending > 0 && <Alert>Watch progress waiting to sync: {pending}</Alert>}
    <SettingRow label={offline ? "Offline" : "Last check"} description={mirror.lastSync ? new Date(mirror.lastSync).toLocaleString() : "Waiting for first sync"}>
      <Button variant="primary" disabled={offline} leadingIcon={<RefreshCw />} onClick={() => { refreshMirror(); void syncLibrary(true); setRequested(true); }}>{phoneSettings.sync.label}</Button>
    </SettingRow>
    {requested && <Alert>Sync requested. Android will start when your network and charging settings allow it.</Alert>}
    <SettingRow label={location.host}>
      <ButtonAnchor href="ytzero-app://setup" leadingIcon={<Server />}>{phoneSettings.server.label}</ButtonAnchor>
    </SettingRow>
  </SettingsSection>;
}

export default function CompanionSettings({ offline }: { offline: boolean }) {
  const { t } = useI18n();
  const prefs = usePreferences();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const view = phoneView(params.get("tab"));
  const title = "Companion settings";
  useDocumentTitle(title);
  const names = { appearance: t("displayAppearance"), navigation: t("displayNavigation"), playback: t("displayPlayback"), downloads: t("downloadsTitle"), sync: "Sync" };
  const groups = [
    { label: t("settingsGroupExperience"), items: ["appearance", "navigation", "playback"] as const },
    { label: t("settingsGroupLibrary"), items: ["downloads", "sync"] as const },
  ].map(group => ({ label: group.label, items: group.items.map(value => ({ value, label: names[value] })) }));
  const select = (tab: string) => navigate(`/companion?tab=${tab}`, { replace: true });
  const toggle = (key: Exclude<keyof Preferences, "size" | "minutes" | "tabs" | "cleanupHours">) => {
    const { label, description } = phoneSettings[key];
    return <SettingRow label={label} description={description}>
      <Switch ariaLabel={label} checked={prefs[key]} onCheckedChange={value => changePreference({ [key]: value })} />
    </SettingRow>;
  };
  const slider = (key: "size" | "minutes", steps: number[], text: string) => {
    const { label } = phoneSettings[key];
    return <SettingRow label={label} htmlFor={key} description={<output htmlFor={key}>{text}</output>}>
      <Slider id={key} min={0} max={steps.length - 1} step={1} value={steps.indexOf(prefs[key])} aria-valuetext={text}
        onChange={index => changePreference({ [key]: steps[index] })} />
    </SettingRow>;
  };
  return <div className="phone-settings">
    <PageHeader className="settings-page-header" title={title} description={`Only on this phone · ${currentOwner()?.name}`}
      actions={<>
        <SettingsSearch groups={groups} extraEntries={phoneSearchEntries(names)} t={t} onNavigate={select} />
        <ButtonLink to={offline ? "/downloads" : "/settings"} leadingIcon={<ArrowLeft />}>{offline ? t("downloadsTitle") : t("settingsTitle")}</ButtonLink>
      </>} />
    <div className="settings-shell">
      <SettingsNav value={view} groups={groups} onChange={select} label={title} />
      <div className="settings-shell__content">
        {view === "appearance" && <SettingsSection title={names.appearance} className="settings-display-group">
          {toggle("eink")}
          {slider("size", interfaceSizes, `${prefs.size}%`)}
        </SettingsSection>}
        {view === "navigation" && <SettingsSection title={names.navigation} className="settings-display-group">
          {toggle("labels")}{toggle("hidePlaying")}
          <BottomBar tabs={prefs.tabs} />
        </SettingsSection>}
        {view === "playback" && <SettingsSection title={names.playback} className="settings-display-group">
          {toggle("largeControls")}{toggle("localFirst")}{toggle("forceLandscape")}{toggle("playback")}
        </SettingsSection>}
        {view === "downloads" && <>
          <SettingsSection title={names.downloads} description="Your server chooses video quality. Your phone has no separate download limit.">
            {toggle("auto")}
            <SettingRow label={phoneSettings.notifications.label} description={phoneSettings.notifications.description}>
              <Button trailingIcon={<ExternalLink />} onClick={() => send("notifications")}>{t("notificationSettingsNav")}</Button>
            </SettingRow>
          </SettingsSection>
          <PhoneCleanup offline={offline} prefs={prefs} />
        </>}
        {view === "sync" && <>
          <SettingsSection title={names.sync}>
            {toggle("background")}
            {prefs.background && slider("minutes", syncIntervals, prefs.minutes < 60 ? `${prefs.minutes} minutes` : prefs.minutes === 60 ? "1 hour" : "3 hours")}
            {toggle("wifi")}{toggle("charging")}
          </SettingsSection>
          <SyncStatus offline={offline} />
        </>}
      </div>
    </div>
  </div>;
}