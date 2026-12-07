"use client";

import React, {
    useState,
    useCallback,
    useRef,
    useEffect,
    useMemo,
} from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import {
    Plus,
    Trash2,
    Sparkles,
    RotateCcw,
    Check,
    Copy,
    Pencil,
    Loader2,
    AlertCircle,
    Save,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CardWrapper } from "@/components/ui/card-wrapper";
import { UploadDropzone } from "@/components/UploadDropzone";
import { ProductForm, ProductParameters } from "@/components/ProductForm";
import { canAffordBulk, runWithConcurrency } from "@/lib/bulk-runner";
import {
    fileToBase64,
    getImageMimeType,
    compressImage,
    cn,
} from "@/lib/utils";
import type {
    Platform,
    ProductCondition,
    DeliveryOption,
    ToneStyle,
    PriceType,
    UploadedImage,
} from "@/lib/types";
import { PLATFORM_DEFAULT_TONES } from "@/lib/types";

// --- Types ---

type RowStatus = "pending" | "generating" | "done" | "error";

interface BulkRow {
    id: string;
    images: UploadedImage[];
    productName: string;
    priceType: PriceType;
    price: string;
    status: RowStatus;
    title: string;
    description: string;
    priceMin?: number;
    priceMax?: number;
    error?: string;
}

// --- Constants (hoisted outside component — CLAUDE.md perf rule) ---

const DEFAULT_PLATFORM: Platform = "olx";
const DEFAULT_TONE: ToneStyle = PLATFORM_DEFAULT_TONES[DEFAULT_PLATFORM];
const DEFAULT_CONDITION: ProductCondition = "używany, w dobrym stanie";
const DEFAULT_DELIVERY: DeliveryOption[] = ["odbiór osobisty", "wysyłka"];
const DEFAULT_PRICE_TYPE: PriceType = "ai_suggest";

const PLATFORM_LIMITS = {
    olx: { title: 70, description: 1500 },
    allegro_lokalnie: { title: 75, description: 1500 },
    facebook_marketplace: { title: 60, description: 1000 },
    vinted: { title: 100, description: 750 },
    ebay: { title: 80, description: 1000 },
    amazon: { title: 200, description: 2000 },
    etsy: { title: 140, description: 1000 },
} as const;

// Snapshot of shared settings frozen at dispatch time — prevents mid-run UI edits from corrupting queued tasks
type SharedSnapshot = {
    platform: Platform;
    tone: ToneStyle;
    condition: ProductCondition;
    delivery: DeliveryOption[];
    notes: string;
};

function makeRow(): BulkRow {
    return {
        id: crypto.randomUUID(),
        images: [],
        productName: "",
        priceType: DEFAULT_PRICE_TYPE,
        price: "",
        status: "pending",
        title: "",
        description: "",
    };
}

// --- Status badge ---

function StatusBadge({ status }: { status: RowStatus }) {
    if (status === "pending") return null;
    if (status === "generating") {
        return (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Generowanie…
            </span>
        );
    }
    if (status === "done") {
        return (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                <Check className="h-3 w-3" aria-hidden="true" />
                Gotowe
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive">
            <AlertCircle className="h-3 w-3" aria-hidden="true" />
            Błąd
        </span>
    );
}

// --- Inline-editable result for a single row ---

function RowResult({
    row,
    platform,
    onTitleChange,
    onDescriptionChange,
}: {
    row: BulkRow;
    platform: Platform;
    onTitleChange: (id: string, value: string) => void;
    onDescriptionChange: (id: string, value: string) => void;
}) {
    const limits = PLATFORM_LIMITS[platform];
    const titleWarning = Math.floor(limits.title * 0.9);
    const descWarning = Math.floor(limits.description * 0.9);

    const [editingTitle, setEditingTitle] = useState(false);
    const [editingDesc, setEditingDesc] = useState(false);
    const [copiedTitle, setCopiedTitle] = useState(false);
    const [copiedDesc, setCopiedDesc] = useState(false);
    const titleRef = useRef<HTMLInputElement>(null);
    const descRef = useRef<HTMLTextAreaElement>(null);
    const copyTitleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const copyDescTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

    useEffect(() => {
        return () => {
            clearTimeout(copyTitleTimer.current);
            clearTimeout(copyDescTimer.current);
        };
    }, []);

    useEffect(() => {
        if (editingTitle) setTimeout(() => titleRef.current?.focus(), 0);
    }, [editingTitle]);

    useEffect(() => {
        if (editingDesc) setTimeout(() => descRef.current?.focus(), 0);
    }, [editingDesc]);

    // Auto-resize textarea
    useEffect(() => {
        const el = descRef.current;
        if (el && editingDesc) {
            el.style.height = "auto";
            el.style.height = el.scrollHeight + "px";
        }
    }, [row.description, editingDesc]);

    const handleCopyTitle = useCallback(async () => {
        try {
            await navigator.clipboard.writeText(row.title);
            setCopiedTitle(true);
            clearTimeout(copyTitleTimer.current);
            copyTitleTimer.current = setTimeout(() => setCopiedTitle(false), 2000);
        } catch {
            /* ignore */
        }
    }, [row.title]);

    const handleCopyDesc = useCallback(async () => {
        try {
            await navigator.clipboard.writeText(row.description);
            setCopiedDesc(true);
            clearTimeout(copyDescTimer.current);
            copyDescTimer.current = setTimeout(() => setCopiedDesc(false), 2000);
        } catch {
            /* ignore */
        }
    }, [row.description]);

    const handleTitleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key === "Enter")) {
            e.preventDefault();
            setEditingTitle(false);
        }
    }, []);

    const handleDescKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key === "Enter")) {
            e.preventDefault();
            setEditingDesc(false);
        }
    }, []);

    return (
        <div className="mt-4 space-y-4">
            {/* Title */}
            <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Tytuł</span>
                    <div className="flex items-center gap-1">
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setEditingTitle((v) => !v)}
                            className={cn(
                                "h-7 px-2 gap-1 text-xs rounded-md transition-colors",
                                editingTitle
                                    ? "bg-success/10 text-success hover:bg-success/20"
                                    : "bg-muted hover:bg-primary/10 hover:text-primary"
                            )}
                            title={editingTitle ? "Zatwierdź" : "Edytuj"}
                        >
                            {editingTitle ? <Check className="h-3 w-3" /> : <Pencil className="h-3 w-3" />}
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={handleCopyTitle}
                            className={cn(
                                "h-7 px-2 gap-1 text-xs rounded-md bg-muted transition-colors",
                                copiedTitle
                                    ? "bg-success/10 text-success"
                                    : "hover:bg-primary/10 hover:text-primary"
                            )}
                        >
                            {copiedTitle ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        </Button>
                    </div>
                </div>
                {editingTitle ? (
                    <>
                        <Input
                            ref={titleRef}
                            value={row.title}
                            onChange={(e) => onTitleChange(row.id, e.target.value)}
                            onKeyDown={handleTitleKeyDown}
                            maxLength={limits.title}
                            placeholder="Tytuł ogłoszenia…"
                            className={cn(
                                "text-sm",
                                row.title.trim().length === 0 && "border-destructive"
                            )}
                            aria-label="Edytuj tytuł"
                        />
                        {row.title.trim().length === 0 && (
                            <p className="text-xs text-destructive">Pole nie może być puste</p>
                        )}
                        <p className={cn(
                            "text-xs",
                            row.title.length > titleWarning ? "text-destructive" : "text-muted-foreground"
                        )}>
                            {row.title.length} / {limits.title} znaków
                        </p>
                    </>
                ) : (
                    <p className="text-sm font-medium leading-snug">{row.title}</p>
                )}
            </div>

            {/* Description */}
            <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Opis</span>
                    <div className="flex items-center gap-1">
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setEditingDesc((v) => !v)}
                            className={cn(
                                "h-7 px-2 gap-1 text-xs rounded-md transition-colors",
                                editingDesc
                                    ? "bg-success/10 text-success hover:bg-success/20"
                                    : "bg-muted hover:bg-primary/10 hover:text-primary"
                            )}
                            title={editingDesc ? "Zatwierdź" : "Edytuj"}
                        >
                            {editingDesc ? <Check className="h-3 w-3" /> : <Pencil className="h-3 w-3" />}
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={handleCopyDesc}
                            className={cn(
                                "h-7 px-2 gap-1 text-xs rounded-md bg-muted transition-colors",
                                copiedDesc
                                    ? "bg-success/10 text-success"
                                    : "hover:bg-primary/10 hover:text-primary"
                            )}
                        >
                            {copiedDesc ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        </Button>
                    </div>
                </div>
                {editingDesc ? (
                    <>
                        <Textarea
                            ref={descRef}
                            value={row.description}
                            onChange={(e) => onDescriptionChange(row.id, e.target.value)}
                            onKeyDown={handleDescKeyDown}
                            maxLength={limits.description}
                            placeholder="Opis ogłoszenia…"
                            rows={6}
                            className={cn(
                                "text-sm resize-y max-h-[40vh] overflow-y-auto",
                                row.description.trim().length === 0 && "border-destructive"
                            )}
                            aria-label="Edytuj opis"
                        />
                        {row.description.trim().length === 0 && (
                            <p className="text-xs text-destructive">Pole nie może być puste</p>
                        )}
                        <p className={cn(
                            "text-xs",
                            row.description.length > descWarning ? "text-destructive" : "text-muted-foreground"
                        )}>
                            {row.description.length} / {limits.description} znaków
                        </p>
                    </>
                ) : (
                    <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-wrap line-clamp-4">{row.description}</p>
                )}
            </div>
        </div>
    );
}

// --- Main component ---

export function BulkGenerator({
    plan,
    creditsAvailable,
    boostCredits,
}: {
    plan: string;
    creditsAvailable: number;
    boostCredits: number;
}) {
    const router = useRouter();
    const { update: updateSession } = useSession();

    // Shared settings
    const [platform, setPlatform] = useState<Platform>(DEFAULT_PLATFORM);
    const [tone, setTone] = useState<ToneStyle>(DEFAULT_TONE);
    const [condition, setCondition] = useState<ProductCondition>(DEFAULT_CONDITION);
    const [delivery, setDelivery] = useState<DeliveryOption[]>(DEFAULT_DELIVERY);
    const [notes, setNotes] = useState("");

    // Rows
    const [rows, setRows] = useState<BulkRow[]>([makeRow()]);

    // Run state
    const [isRunning, setIsRunning] = useState(false);
    const [isSavingAll, setIsSavingAll] = useState(false);
    const [creditError, setCreditError] = useState(false);

    // Session refresh guard (once after run) — mirroring AdGeneratorForm
    const hasRefreshedSession = useRef(false);

    // Sync tone when platform changes
    const handlePlatformChange = useCallback((p: Platform) => {
        setPlatform(p);
        setTone(PLATFORM_DEFAULT_TONES[p]);
    }, []);

    // Row updater helpers
    const setRowField = useCallback(<K extends keyof BulkRow>(id: string, key: K, value: BulkRow[K]) => {
        setRows((prev) => prev.map((r) => (r.id === id ? { ...r, [key]: value } : r)));
    }, []);

    const setRowPartial = useCallback((id: string, patch: Partial<BulkRow>) => {
        setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    }, []);

    const addRow = useCallback(() => {
        setRows((prev) => [...prev, makeRow()]);
    }, []);

    const removeRow = useCallback((id: string) => {
        setRows((prev) => {
            if (prev.length <= 1) return prev;
            return prev.filter((r) => r.id !== id);
        });
    }, []);

    const handleImagesChange = useCallback((id: string, images: UploadedImage[]) => {
        setRowField(id, "images", images);
    }, [setRowField]);

    const handleTitleChange = useCallback((id: string, value: string) => {
        setRowField(id, "title", value);
    }, [setRowField]);

    const handleDescriptionChange = useCallback((id: string, value: string) => {
        setRowField(id, "description", value);
    }, [setRowField]);

    // Per-row price type toggle — simple AI/kwota/darmo selector
    const handlePriceTypeChange = useCallback((id: string, pt: PriceType) => {
        // F3: when switching TO user_provided, leave price intact; only reset for other types
        if (pt !== "user_provided") {
            setRowPartial(id, { priceType: pt, price: "" });
        } else {
            setRowPartial(id, { priceType: pt });
        }
    }, [setRowPartial]);

    const handlePriceInput = useCallback((id: string, val: string) => {
        const sanitized = val.replace(/[^0-9.]/g, "");
        setRowPartial(id, {
            price: sanitized,
            priceType: sanitized ? "user_provided" : "ai_suggest",
        });
    }, [setRowPartial]);

    // Build a task for a single row, closing over a frozen snapshot (not live state)
    const makeTask = useCallback((row: BulkRow, snap: SharedSnapshot) => async () => {
        setRowField(row.id, "status", "generating");
        try {
            const imagesForRequest = await Promise.all(
                row.images.map(async (img) => {
                    const compressed = await compressImage(img.file, 1200, 1200, 0.82);
                    return {
                        base64: await fileToBase64(compressed),
                        filename: img.filename,
                        mimeType: getImageMimeType(img.filename),
                    };
                })
            );

            const res = await fetch("/api/generate-ad", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    platform: snap.platform,
                    tone: snap.tone,
                    condition: snap.condition,
                    delivery: snap.delivery.join(", "),
                    priceType: row.priceType,
                    price: row.priceType === "user_provided" ? row.price : undefined,
                    productName: row.productName,
                    notes: snap.notes,
                    images: imagesForRequest,
                }),
            });

            const data = await res.json();

            if (!res.ok || data.isValid === false) {
                throw new Error(data.error ?? "Błąd generacji");
            }

            setRowPartial(row.id, {
                status: "done",
                title: data.title ?? "",
                description: data.description ?? "",
                priceMin: data.price?.min,
                priceMax: data.price?.max,
            });
        } catch (e) {
            setRowPartial(row.id, {
                status: "error",
                error: e instanceof Error ? e.message : "Błąd",
            });
        }
    }, [setRowField, setRowPartial]);

    const handleGenerateAll = useCallback(async () => {
        setCreditError(false);

        const pendingRows = rows.filter((r) => r.status !== "done");
        const count = pendingRows.length;

        if (count === 0) return;

        if (!canAffordBulk(count, creditsAvailable, boostCredits)) {
            setCreditError(true);
            return;
        }

        // F1: snapshot shared settings once at dispatch — tasks close over this, not live state
        const snap: SharedSnapshot = { platform, tone, condition, delivery, notes };

        hasRefreshedSession.current = false;
        setIsRunning(true);

        try {
            await runWithConcurrency(
                pendingRows.map((row) => makeTask(row, snap)),
                3
            );
        } finally {
            setIsRunning(false);
            // Refresh session once after the full run so sidebar credit counter updates
            if (!hasRefreshedSession.current) {
                hasRefreshedSession.current = true;
                router.refresh();
                updateSession({});
            }
        }
    }, [rows, creditsAvailable, boostCredits, platform, tone, condition, delivery, notes, makeTask, router, updateSession]);

    const handleRetryRow = useCallback((row: BulkRow) => {
        // F4: snapshot current shared settings at retry time (same approach as handleGenerateAll)
        const snap: SharedSnapshot = { platform, tone, condition, delivery, notes };
        const resetRow = { ...row, status: "pending" as RowStatus, error: undefined, title: "", description: "" };
        setRowPartial(row.id, { status: "pending", error: undefined, title: "", description: "" });
        // Fire async; errors handled inside makeTask
        makeTask(resetRow, snap)();
    }, [makeTask, setRowPartial, platform, tone, condition, delivery, notes]);

    const [saveError, setSaveError] = useState<string | null>(null);

    const handleSaveAll = useCallback(async () => {
        const doneRows = rows.filter((r) => r.status === "done");
        if (doneRows.length === 0) return;

        setSaveError(null);
        setIsSavingAll(true);
        try {
            // F2: snapshot platform/tone/condition/delivery at save time (same reason as generation)
            const snap: SharedSnapshot = { platform, tone, condition, delivery, notes };

            for (const row of doneRows) {
                const images = await Promise.all(
                    row.images.map(async (img) => {
                        const compressed = await compressImage(img.file, 1200, 1200, 0.82);
                        return {
                            base64: await fileToBase64(compressed),
                            filename: img.filename,
                            mimeType: getImageMimeType(img.filename),
                        };
                    })
                );

                const res = await fetch("/api/ads", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        platform: snap.platform,
                        title: row.title,
                        description: row.description,
                        status: "DRAFT",
                        priceMin: row.priceMin,
                        priceMax: row.priceMax,
                        images: images.map((img) => ({
                            url: `data:${img.mimeType};base64,${img.base64}`,
                        })),
                        parameters: {
                            tone: snap.tone,
                            condition: snap.condition,
                            delivery: snap.delivery,
                            priceType: row.priceType,
                            price: row.price,
                            productName: row.productName,
                        },
                    }),
                });

                if (!res.ok) {
                    const data = await res.json().catch(() => ({}));
                    throw new Error((data as { error?: string }).error ?? `Błąd zapisu ogłoszenia: ${row.title || row.id}`);
                }
            }

            // F2: redirect inside try — only reached when all saves succeed
            router.push("/dashboard/ads");
        } catch (e) {
            setSaveError(e instanceof Error ? e.message : "Błąd zapisu — spróbuj ponownie");
        } finally {
            setIsSavingAll(false);
        }
    }, [rows, platform, tone, condition, delivery, notes, router]);

    const doneCount = useMemo(() => rows.filter((r) => r.status === "done").length, [rows]);
    const pendingForGenCount = useMemo(
        () => rows.filter((r) => r.status !== "done").length,
        [rows]
    );

    return (
        <div className="space-y-6">
            {/* Page header */}
            <div>
                <h1 className="text-2xl font-bold tracking-tight">Generowanie hurtowe</h1>
                <p className="text-muted-foreground text-sm mt-1">
                    Dodaj wiersze produktów i wygeneruj wszystkie ogłoszenia jednocześnie na wybranej platformie.
                </p>
            </div>

            {/* Shared settings */}
            <CardWrapper title="Wspólne ustawienia">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <ProductForm
                        platform={platform}
                        selectedTone={tone}
                        onPlatformChange={handlePlatformChange}
                        onToneChange={setTone}
                        userPlan={plan}
                    />
                    <ProductParameters
                        condition={condition}
                        price=""
                        delivery={delivery}
                        priceType="ai_suggest"
                        onConditionChange={setCondition}
                        onPriceChange={() => {/* price is per-row */}}
                        onDeliveryChange={setDelivery}
                        onPriceTypeChange={() => {/* price type is per-row */}}
                    />
                </div>
                <div className="mt-4 space-y-2">
                    <label htmlFor="bulk-notes" className="text-sm font-medium leading-none">
                        Dodatkowe informacje <span className="text-muted-foreground text-xs">(opcjonalne — wspólne dla wszystkich)</span>
                    </label>
                    <textarea
                        id="bulk-notes"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="np. uszkodzenia, braki, historia produktu…"
                        rows={3}
                        maxLength={1000}
                        className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 resize-none"
                    />
                    <p className="text-xs text-muted-foreground">{notes.length}/1000 znaków</p>
                </div>
            </CardWrapper>

            {/* Rows */}
            <div className="space-y-4">
                {rows.map((row, index) => (
                    <CardWrapper key={row.id}>
                        {/* Row header */}
                        <div className="flex items-center justify-between gap-3 mb-4">
                            <div className="flex items-center gap-3">
                                <span className="text-sm font-semibold text-muted-foreground">
                                    Produkt {index + 1}
                                </span>
                                <StatusBadge status={row.status} />
                            </div>
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => removeRow(row.id)}
                                disabled={rows.length <= 1 || isRunning}
                                aria-label={`Usuń produkt ${index + 1}`}
                                className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                            >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            {/* Images */}
                            <UploadDropzone
                                images={row.images}
                                onImagesChange={(imgs) => handleImagesChange(row.id, imgs)}
                                maxImages={8}
                            />

                            {/* Per-row inputs */}
                            <div className="space-y-4">
                                {/* Product name */}
                                <div className="space-y-1">
                                    <label
                                        htmlFor={`name-${row.id}`}
                                        className="text-sm font-medium leading-none"
                                    >
                                        Nazwa produktu{" "}
                                        <span className="text-muted-foreground text-xs">(opcjonalne)</span>
                                    </label>
                                    <Input
                                        id={`name-${row.id}`}
                                        name="productName"
                                        autoComplete="off"
                                        value={row.productName}
                                        onChange={(e) => setRowField(row.id, "productName", e.target.value)}
                                        placeholder="np. iPhone 13 Pro, Krzesło IKEA…"
                                        maxLength={200}
                                        disabled={isRunning}
                                    />
                                </div>

                                {/* Price */}
                                <div className="space-y-1">
                                    <label
                                        htmlFor={`price-${row.id}`}
                                        className="text-sm font-medium leading-none"
                                    >
                                        Cena
                                    </label>
                                    <div className="flex items-center gap-2">
                                        <div className="relative flex-1">
                                            <Input
                                                id={`price-${row.id}`}
                                                name="price"
                                                type="text"
                                                inputMode="decimal"
                                                autoComplete="off"
                                                value={row.priceType === "free" ? "" : row.price}
                                                onChange={(e) => handlePriceInput(row.id, e.target.value)}
                                                placeholder="0"
                                                disabled={row.priceType === "free" || isRunning}
                                                className="pr-12 h-10 text-right"
                                                aria-label="Cena produktu"
                                            />
                                            <span
                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm"
                                                aria-hidden="true"
                                            >
                                                PLN
                                            </span>
                                        </div>
                                        <label className="flex items-center gap-2 cursor-pointer shrink-0">
                                            <input
                                                type="checkbox"
                                                checked={row.priceType === "free"}
                                                onChange={(e) =>
                                                    handlePriceTypeChange(
                                                        row.id,
                                                        e.target.checked ? "free" : "ai_suggest"
                                                    )
                                                }
                                                disabled={isRunning}
                                                className="h-4 w-4 rounded border-input accent-primary"
                                                aria-label="Za darmo"
                                            />
                                            <span className="text-sm text-muted-foreground">Za darmo</span>
                                        </label>
                                    </div>
                                    {row.priceType === "ai_suggest" && !row.price && (
                                        <p className="text-xs text-muted-foreground">
                                            AI zasugeruje cenę na podstawie zdjęć
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Error state */}
                        {row.status === "error" && (
                            <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3">
                                <p className="text-sm text-destructive">{row.error ?? "Wystąpił błąd podczas generowania"}</p>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleRetryRow(row)}
                                    disabled={isRunning}
                                    className="shrink-0"
                                >
                                    <RotateCcw className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                                    Ponów
                                </Button>
                            </div>
                        )}

                        {/* Done — inline edit result */}
                        {row.status === "done" && (
                            <RowResult
                                row={row}
                                platform={platform}
                                onTitleChange={handleTitleChange}
                                onDescriptionChange={handleDescriptionChange}
                            />
                        )}
                    </CardWrapper>
                ))}
            </div>

            {/* Add row */}
            <Button
                type="button"
                variant="outline"
                onClick={addRow}
                disabled={isRunning}
                className="w-full"
            >
                <Plus className="h-4 w-4 mr-2" aria-hidden="true" />
                Dodaj produkt
            </Button>

            {/* Credit guard feedback */}
            {creditError && (
                <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-sm text-warning">
                    Za mało kredytów na {pendingForGenCount}{" "}
                    {pendingForGenCount === 1 ? "generację" : "generacje"}.{" "}
                    <a href="/pricing" className="font-medium underline hover:no-underline">
                        Zmień plan lub dokup kredyty →
                    </a>
                </div>
            )}

            {/* Save error feedback */}
            {saveError && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                    {saveError}
                </div>
            )}

            {/* Bottom action bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2 pb-8">
                <Button
                    type="button"
                    size="lg"
                    variant="gradient"
                    className="flex-1 h-12 text-base font-bold"
                    onClick={handleGenerateAll}
                    disabled={isRunning || isSavingAll || pendingForGenCount === 0}
                >
                    {isRunning ? (
                        <>
                            <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                            Generowanie…
                        </>
                    ) : (
                        <>
                            <Sparkles className="h-4 w-4 mr-2" aria-hidden="true" />
                            Generuj wszystkie ({pendingForGenCount}{" "}
                            {pendingForGenCount === 1 ? "kredyt" : "kredytów"})
                        </>
                    )}
                </Button>

                <Button
                    type="button"
                    size="lg"
                    variant="outline"
                    className="flex-1 sm:flex-none sm:min-w-[200px] h-12 text-base font-semibold"
                    onClick={handleSaveAll}
                    disabled={doneCount === 0 || isRunning || isSavingAll}
                >
                    {isSavingAll ? (
                        <>
                            <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                            Zapisywanie…
                        </>
                    ) : (
                        <>
                            <Save className="h-4 w-4 mr-2" aria-hidden="true" />
                            Zapisz wszystkie gotowe
                            {doneCount > 0 && (
                                <span className="ml-1 text-muted-foreground font-normal">({doneCount})</span>
                            )}
                        </>
                    )}
                </Button>
            </div>
        </div>
    );
}
