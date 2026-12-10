import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/features/auth';
import {
  DateRangeFilterPopover,
  ALL_TIME_DATE_RANGE,
  type DateRangeFilterValue,
} from '@/features/shared/components/DateRangeFilterPopover';
import { SortableTableHead } from '@/features/shared/components/SortableTableHead';
import {
  createInitialTableSortCycle,
  getNextTableSortCycleState,
  getTableSortDisplayDirection,
  resolveTableSortDirection,
  type TableSortCycleState,
} from '@/features/shared/utils/tableSortCycle';
import { getDateRangeFromPreset, isDateInRange } from '@/lib/dateRangePresets';
import { supabase } from '@/lib/supabase';
import { Clock, Eye, FileBarChart, Filter, MoreVertical, Plus, Search, Users } from 'lucide-react';
import { fetchCompanyAccountType, fetchConsignments, money } from './consignmentApi';
import { CreateConsignmentDialog } from './CreateConsignmentDialog';
import { ConsignmentDetailDialog } from './ConsignmentDetailDialog';
import { ConsignmentTimelineDialog } from './ConsignmentTimelineDialog';
import { ConsignmentSummaryDialog } from './ConsignmentSummaryDialog';
import { pendingConsignmentPayment, type ConsignmentOrder, type ConsignmentStatus } from './types';

type OwnershipFilter = 'all' | 'mine' | 'team';

const STATUS_LABEL: Record<ConsignmentStatus, string> = {
  open: 'Open',
  partial: 'Partial',
  settled: 'Settled',
  closed: 'Closed',
};

const STATUS_ORDER: ConsignmentStatus[] = ['open', 'partial', 'settled', 'closed'];

type SortKey = 'number' | 'date' | 'client' | 'agent' | 'status' | 'float' | 'balance';

function statusDisplay(row: ConsignmentOrder): { label: string; variant: 'default' | 'secondary' } {
  if (row.status !== 'closed' && pendingConsignmentPayment(row)) {
    return { label: `${STATUS_LABEL[row.status]} · payment needs order`, variant: 'default' };
  }
  return {
    label: STATUS_LABEL[row.status],
    variant: row.status === 'settled' ? 'default' : 'secondary',
  };
}

function compareRows(a: ConsignmentOrder, b: ConsignmentOrder, key: SortKey): number {
  switch (key) {
    case 'number':
      return a.consignment_number.localeCompare(b.consignment_number);
    case 'date':
      return a.order_date.localeCompare(b.order_date) || a.created_at.localeCompare(b.created_at);
    case 'client':
      return a.client_name.localeCompare(b.client_name);
    case 'agent':
      return a.agent_name.localeCompare(b.agent_name);
    case 'status':
      return STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
    case 'float':
      return a.quantity_remaining - b.quantity_remaining;
    case 'balance':
      return a.amount_remaining - b.amount_remaining;
    default:
      return 0;
  }
}

export default function ConsignmentsPage() {
  const { user, impersonatedCompany } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<ConsignmentStatus | 'all'>('all');
  const [ownershipFilter, setOwnershipFilter] = useState<OwnershipFilter>('all');
  const [dateRangeFilter, setDateRangeFilter] = useState<DateRangeFilterValue>(ALL_TIME_DATE_RANGE);
  const [sortState, setSortState] = useState<TableSortCycleState<SortKey>>(createInitialTableSortCycle);
  const [createOpen, setCreateOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [selected, setSelected] = useState<ConsignmentOrder | null>(null);
  const [timeline, setTimeline] = useState<ConsignmentOrder | null>(null);

  const isTeamLeader = user?.role === 'team_leader';

  const companyQuery = useQuery({
    queryKey: ['company-account-type', user?.company_id],
    enabled: !!user?.company_id,
    queryFn: () => fetchCompanyAccountType(user!.company_id!),
  });

  const isStandard = companyQuery.data === 'Standard Accounts';
  const canCreate =
    isStandard &&
    !impersonatedCompany &&
    (user?.role === 'mobile_sales' || user?.role === 'sales_agent' || user?.role === 'team_leader');

  const canSummarize =
    isStandard &&
    (user?.role === 'super_admin' ||
      user?.role === 'team_leader' ||
      user?.role === 'mobile_sales' ||
      user?.role === 'sales_agent');

  const listQuery = useQuery({
    queryKey: ['consignments', user?.company_id, user?.id],
    enabled: !!user?.company_id && isStandard,
    queryFn: fetchConsignments,
  });

  const teamMembersQuery = useQuery({
    queryKey: ['consignment-team-members', user?.id],
    enabled: !!user?.id && isTeamLeader && isStandard,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('leader_teams')
        .select('agent_id')
        .eq('leader_id', user!.id);
      if (error) throw new Error(error.message);
      return (data || []).map((row) => row.agent_id as string);
    },
  });

  const teamMemberIds = useMemo(
    () => new Set(teamMembersQuery.data || []),
    [teamMembersQuery.data]
  );

  const dateRange = useMemo(
    () => getDateRangeFromPreset(dateRangeFilter.preset, dateRangeFilter.customStart, dateRangeFilter.customEnd),
    [dateRangeFilter]
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = (listQuery.data || []).filter((row) => {
      if (isTeamLeader && ownershipFilter === 'mine' && row.agent_id !== user?.id) return false;
      if (isTeamLeader && ownershipFilter === 'team') {
        if (row.agent_id === user?.id || !teamMemberIds.has(row.agent_id)) return false;
      }
      if (status !== 'all' && row.status !== status) return false;
      if ((dateRange.start || dateRange.end) && !isDateInRange(row.order_date, dateRange.start, dateRange.end)) {
        return false;
      }
      if (!needle) return true;
      return (
        row.consignment_number.toLowerCase().includes(needle) ||
        row.client_name.toLowerCase().includes(needle) ||
        row.agent_name.toLowerCase().includes(needle)
      );
    });
    const { key, direction } = resolveTableSortDirection(sortState, 'date', 'desc');
    const sign = direction === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => compareRows(a, b, key) * sign);
  }, [
    listQuery.data,
    search,
    status,
    ownershipFilter,
    isTeamLeader,
    user?.id,
    teamMemberIds,
    dateRange,
    sortState,
  ]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['consignments', user?.company_id, user?.id] });
  };

  const sortDirection = (key: SortKey) => getTableSortDisplayDirection(sortState, key);

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Consignments</h1>
          <p className="text-sm text-muted-foreground">
            Floating stock the client still owes. Each payment becomes an order, and unpaid stock returns to the agent
            when the consignment is closed.
          </p>
        </div>
        <div className="grid w-full grid-cols-1 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:shrink-0">
          {canSummarize && (
            <Button variant="outline" className="h-11 w-full sm:h-10 sm:w-auto" onClick={() => setSummaryOpen(true)}>
              <FileBarChart className="mr-2 h-4 w-4 shrink-0" />
              Generate summary
            </Button>
          )}
          {canCreate && (
            <Button className="h-11 w-full sm:h-10 sm:w-auto" onClick={() => setCreateOpen(true)}>
              <Plus className="mr-2 h-4 w-4 shrink-0" />
              New consignment
            </Button>
          )}
        </div>
      </div>

      {companyQuery.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading company</p>
      ) : !isStandard ? (
        <Card>
          <CardContent className="py-8 text-sm text-muted-foreground">
            Consignment is available for Standard Accounts companies.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-3 md:flex-row">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-9"
                  placeholder="Search number, client, or agent"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
              <DateRangeFilterPopover
                value={dateRangeFilter}
                onChange={setDateRangeFilter}
                triggerClassName="w-full md:w-[220px] justify-between h-10 shrink-0"
              />
              {isTeamLeader && (
                <Select
                  value={ownershipFilter}
                  onValueChange={(value) => setOwnershipFilter(value as OwnershipFilter)}
                >
                  <SelectTrigger className="w-full md:w-[180px] shrink-0">
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4 text-muted-foreground" />
                      <SelectValue placeholder="Owner" />
                    </div>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    <SelectItem value="mine">Mine</SelectItem>
                    <SelectItem value="team">Team</SelectItem>
                  </SelectContent>
                </Select>
              )}
              <Select value={status} onValueChange={(value) => setStatus(value as ConsignmentStatus | 'all')}>
                <SelectTrigger className="w-full md:w-[200px] shrink-0">
                  <div className="flex items-center gap-2">
                    <Filter className="h-4 w-4 text-muted-foreground" />
                    <SelectValue placeholder="Status" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="open">Open</SelectItem>
                  <SelectItem value="partial">Partial</SelectItem>
                  <SelectItem value="settled">Settled</SelectItem>
                  <SelectItem value="closed">Closed</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent>
            {listQuery.isLoading ? (
              <p className="text-sm text-muted-foreground">Loading consignments</p>
            ) : listQuery.isError ? (
              <p className="text-sm text-destructive">
                {listQuery.error instanceof Error ? listQuery.error.message : 'Could not load consignments'}
              </p>
            ) : rows.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center">No consignments match these filters.</p>
            ) : (
              <>
                <div className="md:hidden space-y-2">
                  {rows.map((row) => {
                    const statusMeta = statusDisplay(row);
                    return (
                      <Card key={row.id}>
                        <div className="p-3 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="break-all font-mono text-sm font-semibold leading-snug">
                                {row.consignment_number}
                              </div>
                              <div className="mt-1.5">
                                <Badge variant={statusMeta.variant} className="whitespace-normal text-left text-xs leading-tight">
                                  {statusMeta.label}
                                </Badge>
                              </div>
                              <div className="mt-1.5 text-xs text-muted-foreground">{row.client_name}</div>
                            </div>
                            <DropdownMenu modal={false}>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="h-8 w-8 shrink-0"
                                  aria-label={`Actions for ${row.consignment_number}`}
                                >
                                  <MoreVertical className="h-4 w-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-40">
                                <DropdownMenuItem onSelect={() => window.setTimeout(() => setSelected(row), 0)}>
                                  <Eye className="mr-2 h-4 w-4" />
                                  Open
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => window.setTimeout(() => setTimeline(row), 0)}>
                                  <Clock className="mr-2 h-4 w-4" />
                                  Timeline
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                          <div className="space-y-1.5 border-t pt-2 text-xs">
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-muted-foreground">Agent</span>
                              <span className="text-right font-medium">{row.agent_name}</span>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-muted-foreground">Date</span>
                              <span className="font-medium">{row.order_date}</span>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-muted-foreground">Float left</span>
                              <span className="font-medium">{row.quantity_remaining}</span>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-muted-foreground">Balance left</span>
                              <span className="text-sm font-semibold">{money(row.amount_remaining)}</span>
                            </div>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>

                <div className="hidden md:block w-full overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <SortableTableHead
                          label="Number"
                          sortKey="number"
                          sortDirection={sortDirection('number')}
                          onSort={(key) => setSortState((current) => getNextTableSortCycleState(current, key))}
                        />
                        <SortableTableHead
                          label="Date"
                          sortKey="date"
                          sortDirection={sortDirection('date')}
                          onSort={(key) => setSortState((current) => getNextTableSortCycleState(current, key))}
                        />
                        <SortableTableHead
                          label="Client"
                          sortKey="client"
                          sortDirection={sortDirection('client')}
                          onSort={(key) => setSortState((current) => getNextTableSortCycleState(current, key))}
                        />
                        <SortableTableHead
                          label="Agent"
                          sortKey="agent"
                          sortDirection={sortDirection('agent')}
                          onSort={(key) => setSortState((current) => getNextTableSortCycleState(current, key))}
                        />
                        <SortableTableHead
                          label="Status"
                          sortKey="status"
                          sortDirection={sortDirection('status')}
                          onSort={(key) => setSortState((current) => getNextTableSortCycleState(current, key))}
                        />
                        <SortableTableHead
                          label="Float left"
                          sortKey="float"
                          sortDirection={sortDirection('float')}
                          onSort={(key) => setSortState((current) => getNextTableSortCycleState(current, key))}
                          className="text-right"
                        />
                        <SortableTableHead
                          label="Balance left"
                          sortKey="balance"
                          sortDirection={sortDirection('balance')}
                          onSort={(key) => setSortState((current) => getNextTableSortCycleState(current, key))}
                          className="text-right"
                        />
                        <TableHead className="w-12" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((row) => {
                        const statusMeta = statusDisplay(row);
                        return (
                          <TableRow key={row.id}>
                            <TableCell className="font-medium">{row.consignment_number}</TableCell>
                            <TableCell>{row.order_date}</TableCell>
                            <TableCell>{row.client_name}</TableCell>
                            <TableCell>{row.agent_name}</TableCell>
                            <TableCell>
                              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                            </TableCell>
                            <TableCell className="text-right">{row.quantity_remaining}</TableCell>
                            <TableCell className="text-right">{money(row.amount_remaining)}</TableCell>
                            <TableCell className="text-right">
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button size="icon" variant="ghost" aria-label="Consignment actions">
                                    <MoreVertical className="h-4 w-4" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-40">
                                  <DropdownMenuItem onSelect={() => window.setTimeout(() => setSelected(row), 0)}>
                                    <Eye className="mr-2 h-4 w-4" />
                                    Open
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onSelect={() => window.setTimeout(() => setTimeline(row), 0)}>
                                    <Clock className="mr-2 h-4 w-4" />
                                    Timeline
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}

      <CreateConsignmentDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={refresh} />
      <ConsignmentSummaryDialog
        open={summaryOpen}
        onOpenChange={setSummaryOpen}
        consignments={listQuery.data || []}
        onOpenConsignment={(row) => setSelected(row)}
      />
      <ConsignmentDetailDialog
        consignment={
          selected ? (listQuery.data || []).find((row) => row.id === selected.id) || selected : null
        }
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        onChanged={refresh}
      />
      <ConsignmentTimelineDialog
        consignment={
          timeline ? (listQuery.data || []).find((row) => row.id === timeline.id) || timeline : null
        }
        onOpenChange={(open) => {
          if (!open) setTimeline(null);
        }}
      />
    </div>
  );
}
