export const CLIENT_SEGMENTATION_OPTIONS = [
  { value: 'distributor', label: 'Distributor' },
  { value: 'class_a1', label: 'Class A-1 – Shell, Petron Treats, CVS' },
  { value: 'class_a', label: 'Class A – Aircon / High Foot Traffic' },
  { value: 'class_b', label: 'Class B – Aircon / Minimal Foot Traffic' },
  { value: 'class_c', label: 'Class C – Non-Aircon / High Foot Traffic' },
  { value: 'class_d', label: 'Class D – Non-Aircon / Minimal Foot Traffic' },
] as const;

export type ClientSegmentation = (typeof CLIENT_SEGMENTATION_OPTIONS)[number]['value'];

export const getClientSegmentationLabel = (value?: string | null) =>
  CLIENT_SEGMENTATION_OPTIONS.find((option) => option.value === value)?.label ?? value ?? 'Not set';
