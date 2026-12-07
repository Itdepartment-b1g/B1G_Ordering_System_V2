import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SignatureCanvas } from '@/components/ui/signature-canvas';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/features/auth';
import { useAgentInventory } from '@/features/inventory/hooks';
import { Loader2, Trash2 } from 'lucide-react';
import { lineAmount, money, reorderConsignment, uploadConsignmentSignature } from './consignmentApi';
import { formatTypeName, getVariantTypeStyle, strategyPrice } from './CreateConsignmentDialog';
import type { ConsignmentCreateItem, ConsignmentOrder } from './types';

interface ReorderConsignmentDialogProps {
  consignment: ConsignmentOrder | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}

const PRICING_LABEL = { rsp: 'RSP', dsp: 'DSP', special: 'Special' } as const;

export function ReorderConsignmentDialog({ consignment, open, onOpenChange, onDone }: ReorderConsignmentDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { agentBrands, refreshInventory } = useAgentInventory();
  const [brandName, setBrandName] = useState('');
  const [customPrices, setCustomPrices] = useState<Record<string, number>>({});
  const [items, setItems] = useState<ConsignmentCreateItem[]>([]);
  const [notes, setNotes] = useState('');
  const [showSignature, setShowSignature] = useState(false);
  const [signatureDataUrl, setSignatureDataUrl] = useState('');
  const [saving, setSaving] = useState(false);

  const strategy = consignment?.pricing_strategy ?? 'rsp';
  const brand = agentBrands.find((entry) => entry.name === brandName);

  useEffect(() => {
    if (!open) {
      setBrandName('');
      setCustomPrices({});
      setItems([]);
      setNotes('');
      setShowSignature(false);
      setSignatureDataUrl('');
      setSaving(false);
    }
  }, [open]);

  const total = useMemo(
    () => items.reduce((sum, item) => sum + lineAmount(item.quantity, item.unit_price), 0),
    [items]
  );

  if (!consignment) return null;

  const setItemQuantity = (
    variant: { id: string; name: string; stock: number; sellingPrice?: number; dspPrice?: number; rspPrice?: number; price?: number },
    quantity: number
  ) => {
    if (!brand) return;
    const nextQty = Math.max(0, Math.min(quantity, variant.stock));
    if (nextQty <= 0) {
      setItems((current) => current.filter((item) => item.variant_id !== variant.id));
      return;
    }
    const unit = strategy === 'special' ? customPrices[variant.id] || 0 : strategyPrice(variant, strategy);
    if (strategy !== 'special' && unit <= 0) {
      toast({ title: `No price for ${variant.name}`, variant: 'destructive' });
      return;
    }
    const next: ConsignmentCreateItem = {
      variant_id: variant.id,
      quantity: nextQty,
      unit_price: unit,
      variant_name: variant.name,
      brand_name: brand.name,
    };
    setItems((current) => {
      const exists = current.some((item) => item.variant_id === variant.id);
      return exists ? current.map((item) => (item.variant_id === variant.id ? next : item)) : [...current, next];
    });
  };

  const setSpecialPrice = (variantId: string, price: number) => {
    setCustomPrices((current) => ({ ...current, [variantId]: price }));
    setItems((current) =>
      current.map((item) => (item.variant_id === variantId ? { ...item, unit_price: price } : item))
    );
  };

  const beginSignature = () => {
    if (items.length === 0) {
      toast({ title: 'Add at least one item', variant: 'destructive' });
      return;
    }
    if (items.some((item) => item.unit_price <= 0 || item.quantity <= 0)) {
      toast({ title: 'Each item needs a quantity and a price', variant: 'destructive' });
      return;
    }
    setShowSignature(true);
  };

  const submit = async () => {
    if (!user?.company_id || !signatureDataUrl || saving) return;
    setSaving(true);
    try {
      const signatureUrl = await uploadConsignmentSignature(user.company_id, signatureDataUrl);
      await reorderConsignment({
        consignmentId: consignment.id,
        items: items.map((item) => ({
          variant_id: item.variant_id,
          quantity: item.quantity,
          unit_price: item.unit_price,
        })),
        notes,
        signatureUrl,
      });
      await refreshInventory();
      toast({ title: 'Reorder added', description: 'The quantity left your inventory and is now floating.' });
      onOpenChange(false);
      onDone();
    } catch (error) {
      toast({
        title: 'Could not add the reorder',
        description: error instanceof Error ? error.message : 'Try again',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="z-[80] max-w-3xl max-h-[90vh] overflow-y-auto" overlayClassName="z-[70]">
        <DialogHeader>
          <DialogTitle>Reorder · {consignment.consignment_number}</DialogTitle>
          <DialogDescription>
            {consignment.client_name} orders again. Stock is deducted now and added to this consignment at today&apos;s{' '}
            {PRICING_LABEL[strategy]} prices.
          </DialogDescription>
        </DialogHeader>

        {signatureDataUrl ? (
          <div className="space-y-4">
            <div>
              <h3 className="text-lg font-semibold">Review reorder</h3>
              <p className="text-sm text-muted-foreground">Check the items, then add the reorder.</p>
            </div>
            <div className="space-y-2 rounded-lg border p-3 text-sm">
              {items.map((item) => (
                <div key={item.variant_id} className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium">{item.variant_name}</div>
                    <div className="text-muted-foreground">
                      {item.quantity} × {money(item.unit_price)}
                    </div>
                  </div>
                  <span>{money(lineAmount(item.quantity, item.unit_price))}</span>
                </div>
              ))}
              <div className="flex justify-between border-t pt-2 font-medium">
                <span>Reorder total</span>
                <span>{money(total)}</span>
              </div>
            </div>
            {notes ? (
              <div className="text-sm">
                <div className="text-muted-foreground">Notes</div>
                <div>{notes}</div>
              </div>
            ) : null}
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">Signature</div>
              <img src={signatureDataUrl} alt="Reorder signature" className="h-28 rounded-md border bg-white" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setSignatureDataUrl('')} disabled={saving}>
                Back
              </Button>
              <Button type="button" onClick={submit} disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Adding reorder
                  </>
                ) : (
                  'Add reorder'
                )}
              </Button>
            </div>
          </div>
        ) : showSignature ? (
          <SignatureCanvas
            title="Sign the reorder"
            description="Saving the signature shows a summary before the reorder is added."
            onCancel={() => setShowSignature(false)}
            onSave={(dataUrl) => {
              setSignatureDataUrl(dataUrl);
              setShowSignature(false);
            }}
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-3 text-sm">
              <span className="text-muted-foreground">Pricing</span>
              <Badge variant="secondary">{PRICING_LABEL[strategy]} pricing</Badge>
              <span className="text-muted-foreground">Same as this consignment. The price is saved on this reorder.</span>
            </div>

            <div className="space-y-2">
              <Label>Select Brand *</Label>
              <Select value={brandName} onValueChange={setBrandName}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a brand from your inventory" />
                </SelectTrigger>
                <SelectContent className="z-[90]">
                  {agentBrands.map((entry) => (
                    <SelectItem key={entry.id} value={entry.name}>
                      {entry.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {brand && (
              <div className="space-y-4 rounded-lg border p-4">
                <div>
                  <Label className="text-base font-semibold">Select Products</Label>
                  <p className="text-sm text-muted-foreground">Choose products from your allocated inventory</p>
                </div>
                {Array.from(brand.variantsByType.entries()).map(([typeName, typeVariants], typeIndex) => {
                  const variants = typeVariants.filter((variant) => variant.stock > 0);
                  if (variants.length === 0) return null;
                  const style = getVariantTypeStyle(typeName, typeIndex);
                  return (
                    <div key={typeName} className="space-y-3">
                      <h4 className={`flex items-center gap-2 text-sm font-medium ${style.text}`}>
                        <Badge variant="secondary" className={style.badge}>
                          {formatTypeName(typeName)}
                        </Badge>
                        Available: {variants.length}
                      </h4>
                      <div className="space-y-2 pl-4">
                        {variants.map((variant) => {
                          const selectedItem = items.find((item) => item.variant_id === variant.id);
                          const currentQuantity = selectedItem?.quantity || 0;
                          const displayPrice = strategy !== 'special' ? strategyPrice(variant, strategy) : 0;
                          return (
                            <div key={variant.id} className={`rounded-lg border p-4 ${style.bg} ${style.border}`}>
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex flex-wrap items-center gap-3">
                                  <span className="font-medium">{variant.name}</span>
                                  <Badge variant="default">{variant.stock} in stock</Badge>
                                  {strategy !== 'special' && displayPrice > 0 && (
                                    <span className="text-sm text-muted-foreground">{money(displayPrice)}</span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-3">
                                  {strategy === 'special' && (
                                    <div className="flex items-center gap-2">
                                      <Label className="text-xs">Price</Label>
                                      <Input
                                        type="number"
                                        min={0}
                                        step="0.01"
                                        className="h-8 w-24"
                                        value={customPrices[variant.id] || ''}
                                        placeholder="0.00"
                                        onChange={(event) => setSpecialPrice(variant.id, Number(event.target.value) || 0)}
                                      />
                                    </div>
                                  )}
                                  <div className="flex items-center gap-2">
                                    <Label className="text-xs">Qty</Label>
                                    <Input
                                      type="number"
                                      min={0}
                                      max={variant.stock}
                                      className="h-8 w-20"
                                      value={currentQuantity === 0 ? '' : currentQuantity}
                                      placeholder="0"
                                      onChange={(event) => {
                                        const raw = event.target.value;
                                        setItemQuantity(variant, raw === '' ? 0 : Number.parseInt(raw, 10) || 0);
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {items.length > 0 && (
              <div className="space-y-2 rounded-lg border p-3">
                {items.map((item) => (
                  <div key={item.variant_id} className="flex items-center justify-between gap-3 text-sm">
                    <div>
                      <div className="font-medium">{item.variant_name}</div>
                      <div className="text-muted-foreground">
                        {item.brand_name} · {item.quantity} × {money(item.unit_price)}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span>{money(lineAmount(item.quantity, item.unit_price))}</span>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={() => setItems(items.filter((entry) => entry.variant_id !== item.variant_id))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
                <div className="flex justify-between border-t pt-2 font-medium">
                  <span>Reorder total</span>
                  <span>{money(total)}</span>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="button" onClick={beginSignature}>
                Sign and reorder
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
