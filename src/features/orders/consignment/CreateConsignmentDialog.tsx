import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { SignatureCanvas } from '@/components/ui/signature-canvas';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/features/auth';
import { useAgentInventory } from '@/features/inventory/hooks';
import { PRICING_OPTIONS } from '@/types/database.types';
import { supabase } from '@/lib/supabase';
import { Loader2, Trash2 } from 'lucide-react';
import {
  createConsignment,
  fetchMyConsignmentClients,
  lineAmount,
  money,
  uploadConsignmentSignature,
} from './consignmentApi';
import type { ConsignmentCreateItem, ConsignmentPricingStrategy } from './types';

interface CreateConsignmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}

const VARIANT_TYPE_STYLES: Record<string, { bg: string; border: string; badge: string; text: string }> = {
  flavor: { bg: 'bg-blue-50/50', border: 'border-blue-100', badge: 'bg-blue-100 text-blue-700', text: 'text-blue-700' },
  battery: { bg: 'bg-green-50/50', border: 'border-green-100', badge: 'bg-green-100 text-green-700', text: 'text-green-700' },
  posm: { bg: 'bg-purple-50/50', border: 'border-purple-100', badge: 'bg-purple-100 text-purple-700', text: 'text-purple-700' },
};

const DEFAULT_VARIANT_STYLE = {
  bg: 'bg-orange-50/50',
  border: 'border-orange-100',
  badge: 'bg-orange-100 text-orange-700',
  text: 'text-orange-700',
};

const EXTRA_STYLE_POOL = [
  { bg: 'bg-rose-50/50', border: 'border-rose-100', badge: 'bg-rose-100 text-rose-700', text: 'text-rose-700' },
  { bg: 'bg-cyan-50/50', border: 'border-cyan-100', badge: 'bg-cyan-100 text-cyan-700', text: 'text-cyan-700' },
  { bg: 'bg-amber-50/50', border: 'border-amber-100', badge: 'bg-amber-100 text-amber-700', text: 'text-amber-700' },
];

export function getVariantTypeStyle(type: string, index: number) {
  return VARIANT_TYPE_STYLES[type] || EXTRA_STYLE_POOL[index % EXTRA_STYLE_POOL.length] || DEFAULT_VARIANT_STYLE;
}

export function formatTypeName(type: string) {
  return type.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

export function strategyPrice(
  variant: { rspPrice?: number; dspPrice?: number; sellingPrice?: number; price?: number },
  strategy: ConsignmentPricingStrategy
) {
  const selling = (variant.sellingPrice && variant.sellingPrice > 0 ? variant.sellingPrice : 0) || variant.price || 0;
  if (strategy === 'dsp') return variant.dspPrice && variant.dspPrice > 0 ? variant.dspPrice : selling;
  if (strategy === 'rsp') return variant.rspPrice && variant.rspPrice > 0 ? variant.rspPrice : selling;
  return 0;
}

export function CreateConsignmentDialog({ open, onOpenChange, onCreated }: CreateConsignmentDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { agentBrands, refreshInventory } = useAgentInventory();
  const [clients, setClients] = useState<Array<{ id: string; name: string; company: string | null; email: string | null }>>([]);
  const [loadingClients, setLoadingClients] = useState(false);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [pricingType, setPricingType] = useState<ConsignmentPricingStrategy | ''>('');
  const [clientId, setClientId] = useState('');
  const [brandName, setBrandName] = useState('');
  const [customPrices, setCustomPrices] = useState<Record<string, number>>({});
  const [items, setItems] = useState<ConsignmentCreateItem[]>([]);
  const [notes, setNotes] = useState('');
  const [orderDate, setOrderDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [showSignature, setShowSignature] = useState(false);
  const [signatureDataUrl, setSignatureDataUrl] = useState('');
  const [saving, setSaving] = useState(false);

  const brand = agentBrands.find((entry) => entry.name === brandName);

  useEffect(() => {
    if (!open || !user?.company_id) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('companies')
        .select('team_leader_allowed_pricing, mobile_sales_allowed_pricing')
        .eq('id', user.company_id)
        .maybeSingle();
      if (cancelled) return;
      const strategies =
        user.role === 'team_leader'
          ? data?.team_leader_allowed_pricing || ['rsp_price']
          : data?.mobile_sales_allowed_pricing || ['rsp_price'];
      setAllowed(strategies);
      if (strategies.length === 1) {
        const only = strategies[0];
        setPricingType(only === 'dsp_price' ? 'dsp' : only === 'selling_price' ? 'special' : 'rsp');
      } else {
        setPricingType('');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, user?.company_id, user?.role]);

  useEffect(() => {
    if (!open || !user?.id) return;
    setLoadingClients(true);
    fetchMyConsignmentClients(user.id)
      .then(setClients)
      .catch((error: Error) => {
        toast({ title: 'Could not load clients', description: error.message, variant: 'destructive' });
      })
      .finally(() => setLoadingClients(false));
  }, [open, user?.id, toast]);

  useEffect(() => {
    if (!open) {
      setClientId('');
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

  const setItemQuantity = (
    variant: { id: string; name: string; stock: number; sellingPrice?: number; dspPrice?: number; rspPrice?: number; price?: number },
    quantity: number
  ) => {
    if (!pricingType || !brand) {
      toast({ title: 'Select a pricing strategy first', variant: 'destructive' });
      return;
    }
    const nextQty = Math.max(0, Math.min(quantity, variant.stock));
    if (nextQty <= 0) {
      setItems((current) => current.filter((item) => item.variant_id !== variant.id));
      return;
    }
    const unit = pricingType === 'special' ? customPrices[variant.id] || 0 : strategyPrice(variant, pricingType);
    if (pricingType !== 'special' && unit <= 0) {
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
    if (!clientId) {
      toast({ title: 'Select a client', variant: 'destructive' });
      return;
    }
    if (!pricingType) {
      toast({ title: 'Select a pricing strategy', variant: 'destructive' });
      return;
    }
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
    if (!user?.company_id || !pricingType || !signatureDataUrl || saving) return;
    setSaving(true);
    try {
      const signatureUrl = await uploadConsignmentSignature(user.company_id, signatureDataUrl);
      await createConsignment({
        clientId,
        items,
        orderDate,
        pricingStrategy: pricingType,
        notes,
        signatureUrl,
      });
      await refreshInventory();
      toast({ title: 'Consignment created', description: 'The floated quantity has left your inventory.' });
      onOpenChange(false);
      onCreated();
    } catch (error) {
      toast({
        title: 'Could not create the consignment',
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
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New consignment</DialogTitle>
          <DialogDescription>
            Same client, pricing, and items as an order. Stock is deducted now. Payment is recorded later.
          </DialogDescription>
        </DialogHeader>

        {signatureDataUrl ? (
          <div className="space-y-4">
            <div>
              <h3 className="text-lg font-semibold">Review consignment</h3>
              <p className="text-sm text-muted-foreground">Check the details, then create the consignment.</p>
            </div>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <div className="text-muted-foreground">Client</div>
                <div className="font-medium">{clients.find((client) => client.id === clientId)?.name || 'Client'}</div>
              </div>
              <div>
                <div className="text-muted-foreground">Date</div>
                <div className="font-medium">{orderDate}</div>
              </div>
              <div>
                <div className="text-muted-foreground">Pricing</div>
                <div className="font-medium">
                  {pricingType === 'dsp' ? 'DSP' : pricingType === 'special' ? 'Special' : 'RSP'}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Float total</div>
                <div className="font-medium">{money(total)}</div>
              </div>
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
            </div>
            <div className="space-y-2">
              <div className="text-sm text-muted-foreground">Signature</div>
              <img src={signatureDataUrl} alt="Consignment signature" className="h-28 rounded-md border bg-white" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setSignatureDataUrl('')} disabled={saving}>
                Back
              </Button>
              <Button type="button" onClick={submit} disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Creating consignment
                  </>
                ) : (
                  'Create consignment'
                )}
              </Button>
            </div>
          </div>
        ) : showSignature ? (
          <div className="space-y-4">
            <SignatureCanvas
              title="Sign the consignment"
              description="Saving the signature shows a summary before the consignment is created."
              onCancel={() => setShowSignature(false)}
              onSave={(dataUrl) => {
                setSignatureDataUrl(dataUrl);
                setShowSignature(false);
              }}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Client</Label>
                <Select value={clientId} onValueChange={setClientId} disabled={loadingClients}>
                  <SelectTrigger>
                    <SelectValue placeholder={loadingClients ? 'Loading clients' : 'Select a client'} />
                  </SelectTrigger>
                  <SelectContent>
                    {clients.map((client) => (
                      <SelectItem key={client.id} value={client.id}>
                        {client.name}
                        {client.company ? ` · ${client.company}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Date</Label>
                <Input type="date" value={orderDate} onChange={(event) => setOrderDate(event.target.value)} />
              </div>
            </div>

            <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
              <Label>Pricing strategy</Label>
              {allowed.length <= 1 && pricingType ? (
                <Badge variant="secondary">
                  {pricingType === 'rsp' ? 'RSP Pricing' : pricingType === 'dsp' ? 'DSP Pricing' : 'Special Pricing'}
                </Badge>
              ) : (
                <RadioGroup
                  value={pricingType}
                  onValueChange={(value) => {
                    setPricingType(value as ConsignmentPricingStrategy);
                    setItems([]);
                  }}
                >
                  {allowed.includes('rsp_price') && (
                    <div className="flex items-center gap-3 rounded-lg border p-3">
                      <RadioGroupItem value="rsp" id="cs-rsp" />
                      <Label htmlFor="cs-rsp" className="cursor-pointer">
                        {PRICING_OPTIONS.rsp_price.label}
                        <span className="block text-xs text-muted-foreground">{PRICING_OPTIONS.rsp_price.description}</span>
                      </Label>
                    </div>
                  )}
                  {allowed.includes('dsp_price') && (
                    <div className="flex items-center gap-3 rounded-lg border p-3">
                      <RadioGroupItem value="dsp" id="cs-dsp" />
                      <Label htmlFor="cs-dsp" className="cursor-pointer">
                        {PRICING_OPTIONS.dsp_price.label}
                        <span className="block text-xs text-muted-foreground">{PRICING_OPTIONS.dsp_price.description}</span>
                      </Label>
                    </div>
                  )}
                  {allowed.includes('selling_price') && (
                    <div className="flex items-center gap-3 rounded-lg border p-3">
                      <RadioGroupItem value="special" id="cs-special" />
                      <Label htmlFor="cs-special" className="cursor-pointer">
                        {PRICING_OPTIONS.selling_price.label}
                        <span className="block text-xs text-muted-foreground">{PRICING_OPTIONS.selling_price.description}</span>
                      </Label>
                    </div>
                  )}
                </RadioGroup>
              )}
            </div>

            <div className="space-y-2">
              <Label>Select Brand *</Label>
              <Select value={brandName} onValueChange={setBrandName}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a brand from your inventory" />
                </SelectTrigger>
                <SelectContent>
                  {agentBrands.map((entry) => (
                    <SelectItem key={entry.id} value={entry.name}>
                      {entry.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Select the brand the client wants</p>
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
                          const displayPrice = pricingType && pricingType !== 'special' ? strategyPrice(variant, pricingType) : 0;
                          const out = variant.stock <= 0;
                          return (
                            <div key={variant.id} className={`rounded-lg border p-4 ${style.bg} ${style.border}`}>
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex flex-wrap items-center gap-3">
                                  <span className="font-medium">{variant.name}</span>
                                  <Badge variant={variant.status === 'available' && !out ? 'default' : 'secondary'}>
                                    {variant.stock} in stock
                                  </Badge>
                                  {pricingType !== 'special' && displayPrice > 0 && (
                                    <span className="text-sm text-muted-foreground">{money(displayPrice)}</span>
                                  )}
                                </div>
                                {out ? (
                                  <span className="text-xs text-red-600">No more stock available</span>
                                ) : (
                                  <div className="flex flex-wrap items-center gap-3">
                                    {pricingType === 'special' && (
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
                                )}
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
                  <span>Float total</span>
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
                Sign and create
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
