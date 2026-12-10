-- Allow finance and accounting to view company consignments (same as super_admin).
-- Manage actions stay limited to field roles via can_manage_consignment.

CREATE OR REPLACE FUNCTION public.can_view_consignment(p_company_id uuid, p_agent_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p_company_id IS NOT DISTINCT FROM public.get_auth_company_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.company_id = p_company_id
        AND (
          p.role IN ('super_admin', 'finance', 'accounting')
          OR (
            p.role IN ('mobile_sales', 'sales_agent', 'team_leader')
            AND p.id = p_agent_id
          )
          OR (
            p.role = 'team_leader'
            AND EXISTS (
              SELECT 1
              FROM public.leader_teams lt
              WHERE lt.leader_id = p.id
                AND lt.company_id = p_company_id
                AND lt.agent_id = p_agent_id
            )
          )
        )
    );
$$;
