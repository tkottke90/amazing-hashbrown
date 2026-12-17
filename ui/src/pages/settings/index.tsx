import { Layout } from '@/components/layout';
import { AgentBehaviorPanel } from '@/pages/settings/agent-behavior-panel';
import { EmbeddingsPanel } from '@/pages/settings/embeddings-panel';
import { EvaluationsPanel } from '@/pages/settings/evaluations-panel';
import { GeneralPanel } from '@/pages/settings/general-panel';
import { McpServersPanel } from '@/pages/settings/mcp-servers-panel';
import { ModelProvidersPanel } from '@/pages/settings/model-providers-panel';
import { ModelSettingsPanel } from '@/pages/settings/model-settings-panel';
import { NotificationsPanel } from '@/pages/settings/notifications-panel';
import { SettingsNav, VALID_SLUGS, type SettingsSlug } from '@/pages/settings/settings-nav';
import { SkillsPanel } from '@/pages/settings/skills-panel';
import { StoragePanel } from '@/pages/settings/storage-panel';
import { ToolsPanel } from '@/pages/settings/tools-panel';
import { WorkspacesPanel } from '@/pages/settings/workspaces-panel';
import { confirmNavigateAway } from '@/hooks/use-settings-guard';
import { useLocation } from 'preact-iso';

function resolveSection(raw: string | undefined): SettingsSlug {
  if (raw && VALID_SLUGS.has(raw)) return raw as SettingsSlug;
  return 'general';
}

function ActivePanel({ section }: { section: SettingsSlug }) {
  switch (section) {
    case 'general':
      return <GeneralPanel />;
    case 'storage':
      return <StoragePanel />;
    case 'workspaces':
      return <WorkspacesPanel />;
    case 'model-providers':
      return <ModelProvidersPanel />;
    case 'embeddings':
      return <EmbeddingsPanel />;
    case 'agent-behavior':
      return <AgentBehaviorPanel />;
    case 'tools':
      return <ToolsPanel />;
    case 'model-settings':
      return <ModelSettingsPanel />;
    case 'mcp-servers':
      return <McpServersPanel />;
    case 'skills':
      return <SkillsPanel />;
    case 'notifications':
      return <NotificationsPanel />;
    case 'evaluations':
      return <EvaluationsPanel />;
    default:
      return <GeneralPanel />;
  }
}

// path prop is consumed by preact-iso's Router for route matching
export function SettingsView(_props: { path?: string }) {
  const { query, route } = useLocation();
  const section = resolveSection(query.section as string | undefined);

  function handleNavigate(slug: SettingsSlug) {
    if (!confirmNavigateAway()) return;
    route(`/settings?section=${slug}`);
  }

  return (
    <Layout>
      <div class="flex h-full">
        <SettingsNav activeSlug={section} onNavigate={handleNavigate} />
        <div class="min-h-0 flex-1 overflow-y-auto">
          <ActivePanel section={section} />
        </div>
      </div>
    </Layout>
  );
}
