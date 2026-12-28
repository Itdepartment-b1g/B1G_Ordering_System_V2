-- Clients: optional client segmentation (Distributor, Class A-1, Class A-D)
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS client_segmentation text;

ALTER TABLE public.clients
  DROP CONSTRAINT IF EXISTS clients_client_segmentation_check;

COMMENT ON COLUMN public.clients.client_segmentation IS
  'Client segmentation code (e.g. distributor, class_a1, class_a). Allowed values and labels are defined in app code (CLIENT_SEGMENTATION_OPTIONS).';
