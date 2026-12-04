import { generationLevelLabels } from "@workbench/constant/labels";
import { type ReactNode, useState } from "react";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";

import { type CanvasTheme } from "@workbench/lib/canvas-theme";
import { normalizeGenerationOptions, visibleOptions } from "@workbench/lib/generation-options";
import { computeMediaSize, inferMediaRatio, inferMediaScale, mediaRatioOptions, mediaScaleOptions, parseAspectRatio, readMediaDimensions } from "@workbench/lib/media-size";
import { ArrowLeftRight } from "lucide-react";
import type { AiConfig } from "@workbench/stores/use-config-store";

export const imageQualityOptions = [
    { value: "auto", label: "自动" },
    { value: "low", label: "低" },
    { value: "medium", label: "中" },
    { value: "high", label: "高" },
    { value: "xhigh", label: "极高" },
    { value: "max", label: "最高" },
];
const DIMENSION_STEP = 16;

export const imageAspectOptions = mediaRatioOptions.map((item) => ({ value: item.value, label: item.value === "auto" ? "自动" : item.value }));
export const imageScaleOptions = mediaScaleOptions.map((value) => ({ value, label: value === "auto" ? "自动" : value }));

type ImageSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: "quality" | "size" | "count" | "background", value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
    /** 固定宽高比时只保留质量、分辨率与透明背景。 */
    fixedRatio?: string;
    /** 输入栏已有独立张数与背景开关时可隐藏面板内的张数与透明背景。 */
    hideCountAndBackground?: boolean;
};

export function ImageSettingsPanel({ config, onConfigChange, showTitle = true, fixedRatio, hideCountAndBackground = false, className = "w-[320px] space-y-3" }: ImageSettingsPanelProps) {
    const [snapDimensionToStep, setSnapDimensionToStep] = useState(true);
    const quality = config.quality || "auto";
    const count = Math.max(1, Math.floor(Math.abs(Number(config.count)) || 1));
    const activeSize = config.size || "auto";
    const transparentBackground = config.background === "transparent";
    const selectedScale = inferMediaScale(activeSize);
    const selectedRatio = inferMediaRatio(activeSize);
    const dimensions = readMediaDimensions(activeSize, selectedScale, selectedRatio);
    const options = normalizeGenerationOptions(config.generationOptions);
    const qualityList = visibleOptions(options.quality.filter((option) => option.enabled), quality);
    const scaleList = visibleOptions(options.imageScale.filter((option) => option.enabled), selectedScale);
    const ratioEntries = options.imageRatio.map((option) => ({ ...option, ...(parseAspectRatio(option.value) ?? { width: 0, height: 0 }) }));
    const ratioList = visibleOptions(ratioEntries.filter((option) => option.enabled), selectedRatio)
        .map((option) => ({ ...option, ...(parseAspectRatio(option.value) ?? { width: 0, height: 0 }) }));
    const countList = visibleOptions(options.imageCount.filter((option) => option.enabled), String(count))
        .map((option) => option.label === option.value ? { ...option, label: `${option.value}张` } : option)
        .sort((a, b) => Number(a.value) - Number(b.value));
    const applySize = (scale: string, ratio: string) => onConfigChange("size", computeMediaSize(scale, ratio));
    const selectScale = (scale: string) => applySize(scale, fixedRatio ?? (selectedRatio === "auto" ? "1:1" : selectedRatio));
    const selectRatio = (ratio: string) => applySize(selectedScale, ratio);
    const updateDimension = (key: "width" | "height", value: number | null) => {
        const next = Math.max(1, Math.floor(value || dimensions[key] || 1024));
        const width = key === "width" ? next : dimensions.width;
        const height = key === "height" ? next : dimensions.height;
        onConfigChange("size", `${alignDimension(width, snapDimensionToStep)}x${alignDimension(height, snapDimensionToStep)}`);
    };

    return (
        <div
            className={cn("@container text-foreground", className)}
            onMouseDown={(event) => {
                event.stopPropagation();
                if (event.target instanceof HTMLInputElement) return;
                if (document.activeElement instanceof HTMLInputElement && event.currentTarget.contains(document.activeElement)) document.activeElement.blur();
            }}
        >
            {showTitle ? <div className="text-sm font-semibold">图像设置</div> : null}

            {fixedRatio ? null : (
                <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                        <SettingTitle>比例</SettingTitle>
                        {selectedRatio !== "auto" && (
                            <span className="text-[11px] tabular-nums text-muted-foreground">
                                {dimensions.width} × {dimensions.height}
                            </span>
                        )}
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                        {ratioList.map((item) => {
                            const active = selectedRatio === item.value;
                            return (
                                <button
                                    key={item.value}
                                    type="button"
                                    className={cn(
                                        "flex h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border text-[11px] transition",
                                        active
                                            ? "border-foreground/30 bg-foreground/[0.08] font-medium text-foreground shadow-2xs"
                                            : "border-transparent bg-foreground/[0.035] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
                                    )}
                                    onMouseDown={(event) => event.stopPropagation()}
                                    onClick={() => selectRatio(item.value)}
                                >
                                    <AspectIcon width={item.width} height={item.height} active={active} />
                                    <span className="leading-none">{item.value === "auto" ? "自动" : item.value}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {fixedRatio || hideCountAndBackground ? null : (
                <div className="space-y-1.5">
                    <SettingTitle>生成张数</SettingTitle>
                    <SegmentedTrack columns={Math.min(countList.length, 6)}>
                        {countList.map((item) => (
                            <SegmentItem key={item.value} selected={count === Number(item.value)} onClick={() => onConfigChange("count", item.value)}>
                                {item.label}
                            </SegmentItem>
                        ))}
                    </SegmentedTrack>
                </div>
            )}

            <div className="space-y-1.5">
                <SettingTitle>分辨率</SettingTitle>
                <SegmentedTrack columns={Math.min(scaleList.length, 4)}>
                    {scaleList.map((item) => (
                        <SegmentItem key={item.value} selected={selectedScale === item.value} onClick={() => selectScale(item.value)}>
                            {item.label}
                        </SegmentItem>
                    ))}
                </SegmentedTrack>
            </div>

            <div className="space-y-1.5">
                <SettingTitle>画质</SettingTitle>
                <SegmentedTrack columns={Math.min(qualityList.length, 6)}>
                    {qualityList.map((item) => (
                        <SegmentItem key={item.value} selected={quality === item.value} onClick={() => onConfigChange("quality", item.value)}>
                            {item.label}
                        </SegmentItem>
                    ))}
                </SegmentedTrack>
            </div>

            {fixedRatio ? null : (
                <div className="space-y-1.5 border-t border-border/60 pt-2.5">
                    <div className="flex items-center justify-between gap-2">
                        <SettingTitle>自定义像素</SettingTitle>
                        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground" title="输入完成后自动向上补成 16 的倍数" onMouseDown={(event) => event.stopPropagation()}>
                            <span>16 倍数</span>
                            <ParameterSwitch label="16 倍数对齐" checked={snapDimensionToStep} onChange={setSnapDimensionToStep} />
                        </label>
                    </div>
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                        <DimensionInput prefix="W" value={dimensions.width} disabled={selectedRatio === "auto"} alignToStep={snapDimensionToStep} onChange={(value) => updateDimension("width", value)} />
                        <ArrowLeftRight className="size-3.5 text-muted-foreground/60" aria-hidden="true" />
                        <DimensionInput prefix="H" value={dimensions.height} disabled={selectedRatio === "auto"} alignToStep={snapDimensionToStep} onChange={(value) => updateDimension("height", value)} />
                    </div>
                </div>
            )}

            {hideCountAndBackground ? null : (
                <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2.5">
                    <div className="min-w-0">
                        <SettingTitle>透明背景</SettingTitle>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground/80">生成无背景透明图（部分模型支持）</p>
                    </div>
                    <span className="shrink-0" onMouseDown={(event) => event.stopPropagation()}>
                        <ParameterSwitch label="透明背景" checked={transparentBackground} onChange={(checked) => onConfigChange("background", checked ? "transparent" : "")} />
                    </span>
                </div>
            )}
        </div>
    );
}

function ParameterSwitch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
    return <Switch size="sm" className="image-parameter-switch" aria-label={label} checked={checked} onCheckedChange={onChange}
        onKeyDown={(event) => {
            if (event.key === "ArrowLeft" && checked) onChange(false);
            if (event.key === "ArrowRight" && !checked) onChange(true);
        }} />;
}

export function imageQualityLabel(value: string) {
    return imageQualityOptions.some((item) => item.value === value) ? generationLevelLabels[value] : value;
}

export function imageSizeLabel(size: string) {
    const scale = inferMediaScale(size);
    const ratio = inferMediaRatio(size);
    if (ratio === "auto" || size === "auto") return "自动";
    if (scale === "auto") return ratio;
    return `${scale} · ${ratio}`;
}

function SegmentedTrack({ columns, children }: { columns: number; children: ReactNode }) {
    return (
        <div
            className="grid gap-0.5 rounded-lg bg-foreground/[0.05] p-0.5"
            style={{ gridTemplateColumns: `repeat(${Math.max(1, columns)}, minmax(0, 1fr))` }}
        >
            {children}
        </div>
    );
}

function SegmentItem({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <button
            type="button"
            className={cn(
                "h-7 cursor-pointer truncate rounded-md px-1.5 text-[11.5px] transition",
                selected
                    ? "bg-background font-medium text-foreground shadow-xs dark:bg-foreground/15"
                    : "text-muted-foreground hover:text-foreground",
            )}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function DimensionInput({ prefix, value, disabled, alignToStep, onChange }: { prefix: string; value: number; disabled: boolean; alignToStep: boolean; onChange: (value: number | null) => void }) {
    const commit = (input: HTMLInputElement) => {
        const next = alignDimension(Math.max(1, Math.floor(Number(input.value) || value || 1024)), alignToStep);
        input.value = String(next);
        onChange(next);
    };

    return (
        <label className={cn("flex h-7 items-center overflow-hidden rounded-lg bg-foreground/[0.05] text-[11.5px] text-foreground", disabled && "opacity-45")}>
            <span className="grid w-7 shrink-0 place-items-center text-[11px] font-medium text-muted-foreground">
                {prefix}
            </span>
            <input
                type="number"
                min={1}
                disabled={disabled}
                className="min-w-0 flex-1 bg-transparent pr-2 tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                defaultValue={value || ""}
                key={`${prefix}-${value}`}
                onBlur={(event) => commit(event.currentTarget)}
                onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                }}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function AspectIcon({ width, height, active }: { width: number; height: number; active: boolean }) {
    if (!width || !height) return null;
    const ratio = width / height;
    const boxWidth = ratio >= 1 ? 16 : Math.max(7, Math.round(16 * ratio));
    const boxHeight = ratio >= 1 ? Math.max(7, Math.round(16 / ratio)) : 16;
    return (
        <span className="grid h-4 w-5 place-items-center">
            <span
                className={cn("rounded-[2px] border-[1.5px]", active ? "border-foreground" : "border-current opacity-70")}
                style={{ width: boxWidth, height: boxHeight }}
            />
        </span>
    );
}

function SettingTitle({ children }: { children: string }) {
    return (
        <div className="text-[11.5px] font-medium text-muted-foreground">
            {children}
        </div>
    );
}

function alignDimension(value: number, enabled: boolean) {
    return enabled ? Math.ceil(value / DIMENSION_STEP) * DIMENSION_STEP : value;
}
