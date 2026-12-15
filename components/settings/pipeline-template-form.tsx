"use client";

import * as React from "react";

import { useRouter } from "next/navigation";
import { Check, GripVertical, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { createPipelineTemplateAction, updatePipelineTemplateAction } from "@/app/(app)/library/pipeline-templates/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CANONICAL_STAGES, DEFAULT_STAGE_COLOR, PIPELINE_STAGE_COLORS } from "@/lib/pipeline-templates/constants";
import type {
  PipelineTemplateErrors, PipelineTemplateInput, PipelineTemplateWithStages, PipelineStageInput,
} from "@/lib/pipeline-templates/types";

/**
 * Stage color + probability are stored and round-tripped on save, but they are not
 * wired into the live Pipeline board or metrics yet. Keep the controls off the
 * customer-facing builder until they do something real; flip this to restore UI.
 */
const SHOW_STAGE_COLOR_AND_PROBABILITY = false;

function buildInitial(template?: PipelineTemplateWithStages | null): PipelineTemplateInput {
  return {
    name: template?.name ?? "",
    description: template?.description ?? "",
    isActive: template?.isActive ?? true,
    stages: template?.stages.map((s) => ({
      id: s.id,
      name: s.name, color: s.color, canonicalStage: s.canonicalStage,
      probability: s.probability != null ? String(s.probability) : "",
    })) ?? [],
  };
}

function emptyStage(): PipelineStageInput {
  return { name: "", color: DEFAULT_STAGE_COLOR, canonicalStage: "inquiry", probability: "" };
}

export function PipelineTemplateForm({ template }: { template?: PipelineTemplateWithStages | null }) {
  const router = useRouter();
  const isEdit = !!template;
  const [input, setInput] = React.useState<PipelineTemplateInput>(() => buildInitial(template));
  const [errors, setErrors] = React.useState<PipelineTemplateErrors>({});
  const [pending, startTransition] = React.useTransition();
  const dragIndex = React.useRef<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = React.useState<number | null>(null);

  const set = <K extends keyof PipelineTemplateInput>(key: K, v: PipelineTemplateInput[K]) => {
    setInput((p) => ({ ...p, [key]: v }));
    setErrors((p) => { const n = { ...p }; delete n[key as string]; return n; });
  };

  function updateStage(index: number, patch: Partial<PipelineStageInput>) {
    setInput((p) => ({ ...p, stages: p.stages.map((s, i) => (i === index ? { ...s, ...patch } : s)) }));
    setErrors((p) => { const n = { ...p }; delete n.stages; return n; });
  }

  function addStage() {
    setInput((p) => ({ ...p, stages: [...p.stages, emptyStage()] }));
  }

  function removeStage(index: number) {
    setInput((p) => ({ ...p, stages: p.stages.filter((_, i) => i !== index) }));
  }

  function handleDragStart(index: number) {
    dragIndex.current = index;
  }
  function handleDragOver(e: React.DragEvent, index: number) {
    e.preventDefault();
    setDragOverIndex(index);
  }
  function handleDrop(index: number) {
    const from = dragIndex.current;
    dragIndex.current = null;
    setDragOverIndex(null);
    if (from === null || from === index) return;
    setInput((p) => {
      const stages = [...p.stages];
      const [moved] = stages.splice(from, 1);
      stages.splice(index, 0, moved);
      return { ...p, stages };
    });
  }
  function handleDragEnd() {
    dragIndex.current = null;
    setDragOverIndex(null);
  }

  function handleSubmit() {
    startTransition(async () => {
      const result = isEdit
        ? await updatePipelineTemplateAction(template!.id, input)
        : await createPipelineTemplateAction(input);
      if (result.ok) {
        toast.success(isEdit ? "Pipeline template updated." : "Pipeline template created.");
        router.push("/library/pipeline-templates");
        return;
      }
      if (result.errors) setErrors(result.errors);
      toast.error(result.message ?? "Please fix the highlighted fields.");
    });
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ptn">Pipeline name *</Label>
          <Input id="ptn" value={input.name} onChange={(e) => set("name", e.target.value)}
            placeholder="Standard Wedding Pipeline" aria-invalid={errors.name ? true : undefined} />
          {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
        </div>
        <div className="flex items-end gap-2 pb-1.5">
          <Switch checked={input.isActive} onCheckedChange={(v) => set("isActive", v)} />
          <Label className="text-sm text-foreground">Active</Label>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ptd">Description</Label>
        <Textarea id="ptd" value={input.description} onChange={(e) => set("description", e.target.value)}
          rows={2} placeholder="e.g. How we sell weddings from first inquiry to booking" />
      </div>

      <div className="htc-surface-guidance px-3 py-2.5 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Your stages are what your team works in.</p>
        <p className="mt-1">
          Name and order them for how you actually sell. Each stage also has a reporting category so Hello to Cheers
          can still roll up analytics across venues — that category is not your workflow name.
        </p>
        <p className="mt-1">
          A lead is the prospect record. An inquiry stage is just one early step — you do not have to name a stage
          “Inquiry” for reporting to work.
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold text-heading">Your stages</p>
            <p className="text-xs text-muted-foreground">
              Define the steps your team uses to move a lead from first contact to booking. Drag to reorder.
            </p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={addStage}>+ Add Stage</Button>
        </div>
        {errors.stages && <p className="text-xs text-destructive">{errors.stages}</p>}

        {input.stages.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
            No stages yet. Add one to build this pipeline.
          </p>
        ) : (
          <div className="space-y-2">
            <div
              className={
                SHOW_STAGE_COLOR_AND_PROBABILITY
                  ? "hidden gap-3 px-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:grid sm:grid-cols-[auto_10rem_1fr_minmax(9rem,1fr)_7rem_auto]"
                  : "hidden gap-3 px-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:grid sm:grid-cols-[auto_minmax(12rem,1fr)_minmax(12rem,1.2fr)_auto]"
              }
            >
              <span className="w-8" />
              <span>Your stage</span>
              {SHOW_STAGE_COLOR_AND_PROBABILITY ? <span>Color</span> : null}
              <span>Reporting category</span>
              {SHOW_STAGE_COLOR_AND_PROBABILITY ? <span>Probability %</span> : null}
              <span />
            </div>
            {input.stages.map((stage, i) => (
              <div
                key={stage.id ?? `new-${i}`}
                onDragOver={(e) => handleDragOver(e, i)}
                onDrop={() => handleDrop(i)}
                onDragEnd={handleDragEnd}
                className={`flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-end ${dragOverIndex === i ? "border-primary bg-primary/5" : "border-border"}`}
              >
                <div
                  className="flex shrink-0 cursor-grab items-center gap-1.5 self-start pt-2 text-muted-foreground sm:pt-0 sm:self-center"
                  aria-label="Drag to reorder"
                  draggable
                  onDragStart={() => handleDragStart(i)}
                >
                  <GripVertical className="h-4 w-4" />
                  <span className="text-xs font-medium">{i + 1}</span>
                </div>

                <div className="min-w-0 flex-1 space-y-1.5 sm:max-w-none">
                  <Label className="text-xs sm:sr-only">Your stage</Label>
                  <Input value={stage.name} onChange={(e) => updateStage(i, { name: e.target.value })}
                    placeholder="e.g. Site Visit" className="h-9 text-sm" />
                </div>

                {SHOW_STAGE_COLOR_AND_PROBABILITY ? (
                  <div className="space-y-1.5">
                    <Label className="text-xs sm:sr-only">Color</Label>
                    <div className="flex items-center gap-1.5" role="radiogroup" aria-label={`${stage.name || `Stage ${i + 1}`} color`}>
                      {PIPELINE_STAGE_COLORS.map((color) => {
                        const selected = stage.color.toUpperCase() === color.value;
                        return (
                          <button
                            key={color.value}
                            type="button"
                            title={color.label}
                            aria-label={color.label}
                            aria-checked={selected}
                            role="radio"
                            onClick={() => updateStage(i, { color: color.value })}
                            className={`relative h-7 w-7 rounded-full border-2 transition-transform hover:scale-105 ${selected ? "border-heading ring-2 ring-border ring-offset-1" : "border-white/80"}`}
                            style={{ backgroundColor: color.value }}
                          >
                            {selected && <Check className="absolute inset-0 m-auto h-3.5 w-3.5 text-white drop-shadow" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                <div
                  className="min-w-0 flex-1 space-y-1.5 sm:min-w-40"
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <Label className="text-xs sm:sr-only">Reporting category</Label>
                  <Select
                    value={stage.canonicalStage}
                    onValueChange={(v) => updateStage(i, { canonicalStage: v as PipelineStageInput["canonicalStage"] })}
                    items={CANONICAL_STAGES.map((c) => ({ value: c.value, label: c.label }))}
                  >
                    <SelectTrigger className="h-9 text-sm" aria-label={`Reporting category for ${stage.name || `stage ${i + 1}`}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="z-[100]">
                      {CANONICAL_STAGES.map((c) => (
                        <SelectItem key={c.value} value={c.value}>
                          <span className="font-medium">{c.label}</span>
                          <span className="ml-2 text-xs text-muted-foreground">{c.description}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {SHOW_STAGE_COLOR_AND_PROBABILITY ? (
                  <div className="space-y-1.5 sm:w-28">
                    <Label className="text-xs sm:sr-only">Probability %</Label>
                    <Input type="number" min={0} max={100} value={stage.probability}
                      onChange={(e) => updateStage(i, { probability: e.target.value })}
                      placeholder="Optional" className="h-9 text-sm" />
                  </div>
                ) : null}

                <Button type="button" size="icon-sm" variant="ghost" onClick={() => removeStage(i)}
                  className="self-start text-muted-foreground hover:text-destructive sm:self-end">
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-3">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={pending}>Cancel</Button>
        <Button type="button" onClick={handleSubmit} disabled={pending}>
          {pending ? <><Loader2 className="mr-1 h-4 w-4 animate-spin" />Saving…</> : isEdit ? "Save changes" : "Create pipeline template"}
        </Button>
      </div>
    </div>
  );
}
