import { useEffect } from 'preact/hooks';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FormLayout } from '@/components/form-layout';
import { fetchProviders, providers } from '@/hooks/use-providers';
import { useTitle } from '@/hooks/use-title';
import { FieldError } from './field-error';
import { SaveDiscardBar } from './save-discard-bar';
import { useSettingsSection } from './use-settings-section';

export interface EvaluationsSettings {
  confirmationThresholdUsd: number;
  defaultTrials: number;
  hostedTimeoutMs: number;
  localTimeoutMs: number;
  defaultJudge: { provider: string; model: string } | null;
}

const NO_JUDGE = '';
const pair = (provider: string, model: string) =>
  `${encodeURIComponent(provider)}/${encodeURIComponent(model)}`;

export function EvaluationsPanel() {
  useTitle('Settings - Evaluations');
  const { form, isDirty, isSaving, fetchError, fieldErrors, setField, save, discard } =
    useSettingsSection<EvaluationsSettings>('evaluations');

  useEffect(() => {
    void fetchProviders();
  }, []);

  if (fetchError.value) return <div class="p-6 text-sm text-destructive">{fetchError.value}</div>;
  if (!form.value) return <div class="p-6 text-sm text-muted-foreground">Loading…</div>;

  const f = form.value;
  const judgeValue = f.defaultJudge
    ? pair(f.defaultJudge.provider, f.defaultJudge.model)
    : NO_JUDGE;
  const number = (path: string, e: Event) =>
    setField(path, Number((e.target as HTMLInputElement).value));

  return (
    <div class="flex min-h-full flex-col">
      <div class="flex-1 space-y-6 p-6">
        <Card>
          <CardHeader>
            <CardTitle>Evaluations</CardTitle>
          </CardHeader>
          <CardContent class="space-y-4">
            <FormLayout>
              <div class="space-y-1.5">
                <Label htmlFor="eval-default-judge">Default judge</Label>
                <select
                  id="eval-default-judge"
                  class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={judgeValue}
                  onChange={(e) => {
                    const v = (e.target as HTMLSelectElement).value;
                    if (v === NO_JUDGE) return setField('defaultJudge', null);
                    const [provider = '', model = ''] = v.split('/');
                    setField('defaultJudge', {
                      provider: decodeURIComponent(provider),
                      model: decodeURIComponent(model),
                    });
                  }}
                >
                  <option value={NO_JUDGE}>None: checks that need a judge stay unscored</option>
                  {providers.value.flatMap((p) =>
                    p.models.map((m) => (
                      <option key={pair(p.name, m.id)} value={pair(p.name, m.id)}>
                        {m.id} · {p.name}
                      </option>
                    )),
                  )}
                </select>
                <p class="text-xs text-muted-foreground">
                  Marks the checks a script can&apos;t, like &quot;does this summary read
                  well&quot;. A model should not judge itself, so pick a different one than you
                  test.
                </p>
                <FieldError errors={fieldErrors.value['defaultJudge']} />
              </div>

              <div class="space-y-1.5">
                <Label htmlFor="eval-default-trials">Tries per scenario</Label>
                <Input
                  id="eval-default-trials"
                  type="number"
                  min={1}
                  max={10}
                  value={f.defaultTrials}
                  onInput={(e) => number('defaultTrials', e)}
                />
                <p class="text-xs text-muted-foreground">
                  Models answer differently each time, so each scenario runs this many times.
                </p>
                <FieldError errors={fieldErrors.value['defaultTrials']} />
              </div>

              <div class="space-y-1.5">
                <Label htmlFor="eval-confirm-threshold">Ask before spending more than (USD)</Label>
                <Input
                  id="eval-confirm-threshold"
                  type="number"
                  min={0}
                  step="0.25"
                  value={f.confirmationThresholdUsd}
                  onInput={(e) => number('confirmationThresholdUsd', e)}
                />
                <FieldError errors={fieldErrors.value['confirmationThresholdUsd']} />
              </div>

              <div class="space-y-1.5">
                <Label htmlFor="eval-hosted-timeout">Hosted model timeout (seconds)</Label>
                <Input
                  id="eval-hosted-timeout"
                  type="number"
                  min={1}
                  value={Math.round(f.hostedTimeoutMs / 1000)}
                  onInput={(e) =>
                    setField('hostedTimeoutMs', Number((e.target as HTMLInputElement).value) * 1000)
                  }
                />
                <FieldError errors={fieldErrors.value['hostedTimeoutMs']} />
              </div>

              <div class="space-y-1.5">
                <Label htmlFor="eval-local-timeout">Local model timeout (seconds)</Label>
                <Input
                  id="eval-local-timeout"
                  type="number"
                  min={1}
                  value={Math.round(f.localTimeoutMs / 1000)}
                  onInput={(e) =>
                    setField('localTimeoutMs', Number((e.target as HTMLInputElement).value) * 1000)
                  }
                />
                <p class="text-xs text-muted-foreground">
                  Local models can take minutes to load on the first call, so they get longer. A
                  model calibrated on the Evaluations page uses its own limit instead.
                </p>
                <FieldError errors={fieldErrors.value['localTimeoutMs']} />
              </div>
            </FormLayout>
          </CardContent>
        </Card>
      </div>
      <SaveDiscardBar
        isDirty={isDirty.value}
        isSaving={isSaving.value}
        onSave={() => void save()}
        onDiscard={discard}
      />
    </div>
  );
}
