import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/features/auth';
import {
  ALL_TIME_DATE_RANGE,
  DateRangeFilterPopover,
  type DateRangeFilterValue,
} from '@/features/shared/components/DateRangeFilterPopover';
import {
  DEFAULT_PAGE_SIZE,
  getListPaginationSlice,
  ListPagination,
  type PageSize,
} from '@/features/shared/components/ListPagination';
import { getDatePresetLabel, getDateRangeFromPreset } from '@/lib/dateRangePresets';
import { supabase } from '@/lib/supabase';
import { Printer } from 'lucide-react';
import { money } from './consignmentApi';
import {
  buildConsignmentSummary,
  type SummaryBrand,
  type SummaryConsignmentRow,
  type SummaryTotals,
} from './consignmentSummary';
import {
  generateAndOpenConsignmentSummaryPrint,
  type ConsignmentSummaryMeta,
} from './generateConsignmentSummaryPrint';
import type { ConsignmentOrder, ConsignmentStatus } from './types';

interface ConsignmentSummaryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  consignments: ConsignmentOrder[];
  onOpenConsignment: (consignment: ConsignmentOrder) => void;
}

type Metric = 'consignments' | 'floated' | 'paid' | 'left' | 'returned';

/** Which card is open, and for which part of the summary ('all' or a client id). */
type Drill = { scope: string; metric: Metric };

const DRILL_TITLE: Record<Metric, string> = {
  consignments: 'All consignments in this summary',
  floated: 'Consignments with consigned items',
  paid: 'Consignments with paid items',
  left: 'Consignments with items still left with the client',
  returned: 'Consignments with returned items',
};

const STATUS_LABEL: Record<ConsignmentStatus | 'all', string> = {
  all: 'All statuses',
  open: 'Open',
  partial: 'Partial',
  settled: 'Settled',
  closed: 'Closed',
};

type Person = { id: string; name: string; role: string };

function typeLabel(type: string | null | undefined): string {
  const value = (type || '').trim();
  if (!value) return '';
  return value.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

export function ConsignmentSummaryDialog({
  open,
  onOpenChange,
  consignments,
  onOpenConsignment,
}: ConsignmentSummaryDialogProps) {
  const { user } = useAuth();
  const role = user?.role;
  const isSuperAdmin = role === 'super_admin';
  const isTeamLeader = role === 'team_leader';
  const canPickPerson = isSuperAdmin || isTeamLeader;

  const [who, setWho] = useState('all');
  const [clientId, setClientId] = useState('all');
  const [status, setStatus] = useState<ConsignmentStatus | 'all'>('all');
  const [dateRange, setDateRange] = useState<DateRangeFilterValue>(ALL_TIME_DATE_RANGE);
  const [applied, setApplied] = useState<ConsignmentSummaryMeta | null>(null);
  const [drill, setDrill] = useState<Drill | null>(null);

  useEffect(() => {
    if (!open) {
      setWho('all');
      setClientId('all');
      setStatus('all');
      setDateRange(ALL_TIME_DATE_RANGE);
      setApplied(null);
      setDrill(null);
    }
  }, [open]);

  const teamLinksQuery = useQuery({
    queryKey: ['consignment-summary-teams', user?.company_id, user?.id],
    enabled: open && canPickPerson && !!user?.id,
    queryFn: async () => {
      let query = supabase.from('leader_teams').select('leader_id, agent_id');
      if (isTeamLeader) query = query.eq('leader_id', user!.id);
      const { data, error } = await query;
      if (error) return { links: [] as Array<{ leader_id: string; agent_id: string }>, names: {} as Record<string, string> };
      const links = (data || []) as Array<{ leader_id: string; agent_id: string }>;
      const leaderIds = Array.from(new Set(links.map((link) => link.leader_id)));
      const names: Record<string, string> = {};
      if (leaderIds.length > 0) {
        const { data: profiles } = await supabase.from('profiles').select('id, full_name').in('id', leaderIds);
        (profiles || []).forEach((profile) => {
          names[profile.id as string] = (profile.full_name as string) || 'Team leader';
        });
      }
      return { links, names };
    },
  });

  const teamMembers = useMemo(() => {
    const map = new Map<string, Set<string>>();
    (teamLinksQuery.data?.links || []).forEach((link) => {
      const set = map.get(link.leader_id) ?? new Set<string>();
      set.add(link.agent_id);
      map.set(link.leader_id, set);
    });
    return map;
  }, [teamLinksQuery.data]);

  const people = useMemo(() => {
    const map = new Map<string, Person>();
    consignments.forEach((row) => {
      if (!map.has(row.agent_id)) {
        map.set(row.agent_id, { id: row.agent_id, name: row.agent_name, role: row.agent_role });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [consignments]);

  const leaderOptions = useMemo(() => {
    if (!isSuperAdmin) return [];
    const names = teamLinksQuery.data?.names || {};
    return Array.from(teamMembers.keys())
      .map((id) => ({
        id,
        name: names[id] || people.find((person) => person.id === id)?.name || 'Team leader',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [isSuperAdmin, teamMembers, teamLinksQuery.data, people]);

  const personRows = useMemo(() => {
    if (!canPickPerson || who === 'all') return consignments;
    if (who.startsWith('agent:')) {
      const id = who.slice('agent:'.length);
      return consignments.filter((row) => row.agent_id === id);
    }
    if (who.startsWith('team:')) {
      const id = who.slice('team:'.length);
      const members = teamMembers.get(id) ?? new Set<string>();
      return consignments.filter((row) => row.agent_id === id || members.has(row.agent_id));
    }
    return consignments;
  }, [canPickPerson, who, consignments, teamMembers]);

  const clientOptions = useMemo(() => {
    const map = new Map<string, string>();
    personRows.forEach((row) => map.set(row.client_id, row.client_name));
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [personRows]);

  useEffect(() => {
    if (clientId !== 'all' && !clientOptions.some((client) => client.id === clientId)) {
      setClientId('all');
    }
  }, [clientId, clientOptions]);

  const personLabel = useMemo(() => {
    if (!canPickPerson) return user?.full_name || 'My consignments';
    if (who === 'all') return isSuperAdmin ? 'Everyone' : 'Me and my team';
    if (who.startsWith('team:')) {
      const id = who.slice('team:'.length);
      return `Team of ${leaderOptions.find((leader) => leader.id === id)?.name || 'team leader'}`;
    }
    const id = who.slice('agent:'.length);
    return people.find((person) => person.id === id)?.name || 'Agent';
  }, [canPickPerson, who, isSuperAdmin, leaderOptions, people, user?.full_name]);

  // Recomputed from the live list so it stays correct after a consignment is changed.
  const summary = useMemo(() => {
    if (!applied) return null;
    const range = getDateRangeFromPreset(dateRange.preset, dateRange.customStart, dateRange.customEnd);
    const scoped = personRows.filter((row) => clientId === 'all' || row.client_id === clientId);
    return buildConsignmentSummary(scoped, { start: range.start, end: range.end, status });
  }, [applied, personRows, clientId, status, dateRange]);

  const generate = () => {
    setDrill(null);
    setApplied({
      personLabel,
      dateLabel: getDatePresetLabel(dateRange.preset, dateRange.customStart, dateRange.customEnd),
      clientLabel:
        clientId === 'all' ? 'All clients' : clientOptions.find((client) => client.id === clientId)?.name || 'Client',
      statusLabel: STATUS_LABEL[status],
      generatedBy: user?.full_name || 'User',
    });
  };

  const toggleDrill = (scope: string, metric: Metric) => {
    setDrill((current) => (current && current.scope === scope && current.metric === metric ? null : { scope, metric }));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[92vh] w-[calc(100vw-1rem)] max-w-4xl overflow-y-auto p-4 sm:p-6 [&>*]:min-w-0"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Consignment summary</DialogTitle>
          <DialogDescription>
            See every item consigned by brand and variant: how many were consigned, paid, left with the client, and
            returned.
          </DialogDescription>
        </DialogHeader>

        {applied && summary ? (
          <div className="space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1.5 text-sm">
                <Badge variant="secondary" className="max-w-full whitespace-normal break-words">{applied.personLabel}</Badge>
                <Badge variant="secondary" className="max-w-full whitespace-normal break-words">{applied.dateLabel}</Badge>
                <Badge variant="secondary" className="max-w-full whitespace-normal break-words">{applied.clientLabel}</Badge>
                <Badge variant="secondary" className="max-w-full whitespace-normal break-words">{applied.statusLabel}</Badge>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex">
                <Button type="button" variant="outline" onClick={() => setApplied(null)}>
                  Change filters
                </Button>
                <Button
                  type="button"
                  onClick={() => generateAndOpenConsignmentSummaryPrint(summary, applied)}
                  disabled={summary.brands.length === 0}
                >
                  <Printer className="mr-2 h-4 w-4 shrink-0" />
                  Print summary
                </Button>
              </div>
            </div>

            {summary.brands.length === 0 ? (
              <p className="rounded-md border bg-muted/40 px-3 py-6 text-center text-sm text-muted-foreground">
                No consigned items match these filters.
              </p>
            ) : (
              <>
                <div className="space-y-2">
                  <h3 className="text-sm font-medium">Overall total</h3>
                  <OverviewCards
                    totals={summary.totals}
                    consignmentCount={summary.consignmentCount}
                    active={drill?.scope === 'all' ? drill.metric : null}
                    onSelect={(metric) => toggleDrill('all', metric)}
                  />
                  {drill?.scope === 'all' ? (
                    <DrillPanel
                      metric={drill.metric}
                      rows={summary.consignments}
                      onOpen={onOpenConsignment}
                      onClose={() => setDrill(null)}
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Click a card to see the consignments behind that number.
                    </p>
                  )}
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-medium">By brand</h3>
                  {summary.brands.map((brand) => (
                    <BrandSection key={brand.brand} brand={brand} />
                  ))}
                </div>

                {summary.clients.length > 1 ? (
                  <div className="space-y-2">
                    <h3 className="text-sm font-medium">By client</h3>
                    <Accordion type="single" collapsible className="rounded-lg border px-3 sm:px-4">
                      {summary.clients.map((client) => (
                        <AccordionItem key={client.clientId} value={client.clientId}>
                          <AccordionTrigger className="hover:no-underline">
                            <span className="flex flex-wrap items-center gap-2 text-left">
                              <span className="font-medium">{client.clientName}</span>
                              <span className="text-xs font-normal text-muted-foreground">
                                {client.consignmentCount} consignment{client.consignmentCount === 1 ? '' : 's'} ·{' '}
                                {client.totals.floated} consigned · {client.totals.left} left
                              </span>
                            </span>
                          </AccordionTrigger>
                          <AccordionContent className="space-y-3">
                            <OverviewCards
                              totals={client.totals}
                              active={drill?.scope === client.clientId ? drill.metric : null}
                              onSelect={(metric) => toggleDrill(client.clientId, metric)}
                            />
                            {drill?.scope === client.clientId ? (
                              <DrillPanel
                                metric={drill.metric}
                                rows={client.consignments}
                                onOpen={onOpenConsignment}
                                onClose={() => setDrill(null)}
                              />
                            ) : null}
                            {client.brands.map((brand) => (
                              <BrandSection key={brand.brand} brand={brand} />
                            ))}
                          </AccordionContent>
                        </AccordionItem>
                      ))}
                    </Accordion>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {canPickPerson ? (
                <div className="space-y-2 sm:col-span-2">
                  <Label>{isSuperAdmin ? 'Team leader or agent' : 'Agent'}</Label>
                  <Select value={who} onValueChange={setWho}>
                    <SelectTrigger>
                      <SelectValue placeholder="Choose who to summarize" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{isSuperAdmin ? 'Everyone' : 'Me and my team'}</SelectItem>
                      {leaderOptions.map((leader) => (
                        <SelectItem key={`team-${leader.id}`} value={`team:${leader.id}`}>
                          Team of {leader.name}
                        </SelectItem>
                      ))}
                      {people.map((person) => (
                        <SelectItem key={`agent-${person.id}`} value={`agent:${person.id}`}>
                          {person.name}
                          {person.id === user?.id ? ' (me)' : ''}
                          {person.role === 'team_leader' ? ' · Team leader' : ' · Agent'}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}

              <div className="space-y-2">
                <Label>Date range</Label>
                <DateRangeFilterPopover
                  value={dateRange}
                  onChange={setDateRange}
                  modal
                  triggerClassName="w-full justify-between h-10"
                />
              </div>

              <div className="space-y-2">
                <Label>Client</Label>
                <Select value={clientId} onValueChange={setClientId}>
                  <SelectTrigger>
                    <SelectValue placeholder="All clients" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All clients</SelectItem>
                    {clientOptions.map((client) => (
                      <SelectItem key={client.id} value={client.id}>
                        {client.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Status</Label>
                <Select value={status} onValueChange={(value) => setStatus(value as ConsignmentStatus | 'all')}>
                  <SelectTrigger>
                    <SelectValue placeholder="All statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(STATUS_LABEL) as Array<ConsignmentStatus | 'all'>).map((key) => (
                      <SelectItem key={key} value={key}>
                        {STATUS_LABEL[key]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <p className="text-xs text-muted-foreground">
              Items are counted on the day they were consigned: the initial float on the consignment date, and each
              reorder on its own date. Paid, left and returned show their current status.
            </p>

            <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="button" onClick={generate}>
                Generate summary
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const STAT_TONE = {
  floated: 'border-l-slate-400',
  paid: 'border-l-emerald-500',
  left: 'border-l-amber-500',
  returned: 'border-l-sky-500',
} as const;

function OverviewCards({
  totals,
  consignmentCount,
  active,
  onSelect,
}: {
  totals: SummaryTotals;
  consignmentCount?: number;
  active: Metric | null;
  onSelect: (metric: Metric) => void;
}) {
  const stats = [
    { key: 'floated' as const, label: 'Consigned', qty: totals.floated, value: totals.floatedValue },
    { key: 'paid' as const, label: 'Paid', qty: totals.paid, value: totals.paidValue },
    { key: 'left' as const, label: 'Left with client', qty: totals.left, value: totals.leftValue },
    { key: 'returned' as const, label: 'Returned', qty: totals.returned, value: totals.returnedValue },
  ];
  const ring = (metric: Metric) => (active === metric ? 'ring-2 ring-primary' : 'hover:bg-muted/40');
  return (
    <div className={`grid grid-cols-2 gap-2 sm:gap-3 ${consignmentCount != null ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>
      {consignmentCount != null ? (
        <button type="button" className="col-span-2 text-left sm:col-span-1" onClick={() => onSelect('consignments')}>
          <Card className={`h-full transition-colors ${ring('consignments')}`}>
            <CardContent className="p-3">
              <p className="text-xs text-muted-foreground">Consignments</p>
              <p className="mt-1 text-xl font-semibold">{consignmentCount}</p>
            </CardContent>
          </Card>
        </button>
      ) : null}
      {stats.map((stat) => (
        <button key={stat.key} type="button" className="text-left" onClick={() => onSelect(stat.key)}>
          <Card className={`h-full border-l-4 transition-colors ${STAT_TONE[stat.key]} ${ring(stat.key)}`}>
            <CardContent className="p-3">
              <p className="text-xs text-muted-foreground">{stat.label}</p>
              <p className="mt-1 text-xl font-semibold">
                {stat.qty} <span className="text-xs font-normal text-muted-foreground">pcs</span>
              </p>
              <p className="text-xs text-muted-foreground">{money(stat.value)}</p>
            </CardContent>
          </Card>
        </button>
      ))}
    </div>
  );
}

const STATUS_BADGE: Record<ConsignmentStatus, string> = {
  open: 'Open',
  partial: 'Partial',
  settled: 'Settled',
  closed: 'Closed',
};

function DrillPanel({
  metric,
  rows,
  onOpen,
  onClose,
}: {
  metric: Metric;
  rows: SummaryConsignmentRow[];
  onOpen: (consignment: ConsignmentOrder) => void;
  onClose: () => void;
}) {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  const shown = useMemo(
    () => rows.filter((row) => (metric === 'consignments' ? true : row.totals[metric] > 0)),
    [rows, metric],
  );
  const pagination = useMemo(() => getListPaginationSlice(shown, page, pageSize), [shown, page, pageSize]);

  useEffect(() => {
    setPage(0);
  }, [metric, pageSize, rows]);

  const highlight = (key: Metric) => (metric === key ? 'font-semibold text-foreground' : 'text-muted-foreground');
  const from = shown.length === 0 ? 0 : pagination.startIndex + 1;
  const to = Math.min(pagination.endIndex, shown.length);

  return (
    <div className="rounded-lg border">
      <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2">
        <span className="text-sm font-medium">
          {DRILL_TITLE[metric]} <span className="font-normal text-muted-foreground">({shown.length})</span>
        </span>
        <Button type="button" variant="ghost" size="sm" className="h-7" onClick={onClose}>
          Hide
        </Button>
      </div>
      {shown.length === 0 ? (
        <p className="px-3 py-4 text-sm text-muted-foreground">No consignments for this number.</p>
      ) : (
        <>
          <ul className="max-h-72 divide-y overflow-y-auto">
            {pagination.pagedItems.map(({ consignment, totals }) => (
              <li key={consignment.id}>
                <button
                  type="button"
                  className="flex w-full flex-col gap-1 px-3 py-2 text-left text-sm hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                  onClick={() => onOpen(consignment)}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{consignment.consignment_number}</span>
                      <Badge variant="secondary">{STATUS_BADGE[consignment.status]}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {consignment.client_name} · {consignment.agent_name} · {consignment.order_date}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-x-3 text-xs">
                    <span className={highlight('floated')}>{totals.floated} consigned</span>
                    <span className={highlight('paid')}>{totals.paid} paid</span>
                    <span className={highlight('left')}>{totals.left} left</span>
                    <span className={highlight('returned')}>{totals.returned} returned</span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          <div className="space-y-2 border-t px-3 py-2">
            <p className="text-xs text-muted-foreground">
              Showing {from}–{to} of {shown.length}
            </p>
            <ListPagination
              pageSize={pageSize}
              safePage={pagination.safePage}
              pageCount={pagination.pageCount}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(0);
              }}
              onPrevious={() => setPage((current) => Math.max(0, pagination.safePage - 1))}
              onNext={() =>
                setPage((current) => Math.min(pagination.pageCount - 1, pagination.safePage + 1))
              }
            />
          </div>
        </>
      )}
    </div>
  );
}

function BrandSection({ brand }: { brand: SummaryBrand }) {
  const totals = brand.totals;
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex flex-col gap-2 border-b bg-muted/50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <span className="text-base font-semibold">{brand.brand}</span>
          <span className="text-xs text-muted-foreground">
            {brand.lines.length} variant{brand.lines.length === 1 ? '' : 's'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Brand total:</span>
          <span className="rounded-full border bg-background px-2 py-0.5">{totals.floated} consigned</span>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-700">
            {totals.paid} paid
          </span>
          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800">
            {totals.left} left
          </span>
          {totals.returned > 0 ? (
            <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-sky-700">
              {totals.returned} returned
            </span>
          ) : null}
          <span className="rounded-full border bg-background px-2 py-0.5 font-medium">{money(totals.floatedValue)}</span>
        </div>
      </div>
      <ul className="divide-y sm:hidden">
        {brand.lines.map((line) => (
          <li key={line.variantId} className="px-3 py-2 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 break-words font-medium leading-tight">{line.variantName}</span>
              {typeLabel(line.variantType) ? (
                <span className="shrink-0 text-xs text-muted-foreground">{typeLabel(line.variantType)}</span>
              ) : null}
            </div>
            <div className="mt-1.5 grid grid-cols-4 gap-1.5 text-center">
              <div className="rounded-md bg-muted/50 py-1">
                <div className="text-[10px] uppercase text-muted-foreground">Consigned</div>
                <div className="font-semibold tabular-nums">{line.floated}</div>
              </div>
              <div className="rounded-md bg-emerald-50 py-1">
                <div className="text-[10px] uppercase text-muted-foreground">Paid</div>
                <div className="font-semibold tabular-nums text-emerald-700">{line.paid}</div>
              </div>
              <div className="rounded-md bg-amber-50 py-1">
                <div className="text-[10px] uppercase text-muted-foreground">Left</div>
                <div className="font-semibold tabular-nums text-amber-800">{line.left}</div>
              </div>
              <div className="rounded-md bg-sky-50 py-1">
                <div className="text-[10px] uppercase text-muted-foreground">Returned</div>
                <div className="font-semibold tabular-nums text-sky-700">{line.returned}</div>
              </div>
            </div>
            <div className="mt-1.5 flex justify-between text-xs tabular-nums text-muted-foreground">
              <span>
                Consigned <span className="font-semibold text-foreground">{money(line.floatedValue)}</span>
              </span>
              <span>
                Paid <span className="font-semibold text-emerald-700">{money(line.paidValue)}</span>
              </span>
            </div>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full min-w-[760px] table-fixed text-sm">
          <colgroup>
            <col />
            <col className="w-[100px]" />
            <col className="w-[88px]" />
            <col className="w-[64px]" />
            <col className="w-[64px]" />
            <col className="w-[84px]" />
            <col className="w-[120px]" />
            <col className="w-[110px]" />
          </colgroup>
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="p-2 font-medium">Variant</th>
              <th className="p-2 font-medium">Type</th>
              <th className="p-2 text-right font-medium">Consigned</th>
              <th className="p-2 text-right font-medium">Paid</th>
              <th className="p-2 text-right font-medium">Left</th>
              <th className="p-2 text-right font-medium">Returned</th>
              <th className="p-2 text-right font-medium">Consigned value</th>
              <th className="p-2 text-right font-medium">Paid value</th>
            </tr>
          </thead>
          <tbody>
            {brand.lines.map((line) => (
              <tr key={line.variantId} className="border-t">
                <td className="break-words p-2 font-medium">{line.variantName}</td>
                <td className="p-2 text-muted-foreground">{typeLabel(line.variantType) || '—'}</td>
                <td className="p-2 text-right">{line.floated}</td>
                <td className="p-2 text-right text-emerald-700">{line.paid}</td>
                <td className="p-2 text-right text-amber-800">{line.left}</td>
                <td className="p-2 text-right text-sky-700">{line.returned}</td>
                <td className="p-2 text-right">{money(line.floatedValue)}</td>
                <td className="p-2 text-right">{money(line.paidValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
