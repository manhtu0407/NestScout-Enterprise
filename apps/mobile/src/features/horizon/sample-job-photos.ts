import type { ImageSourcePropType } from 'react-native';

import { sampleWorkerJobs, type WorkerJob } from './worker-jobs';

const photos: Readonly<Record<string, readonly ImageSourcePropType[]>> = __DEV__ ? {
  'job-o1': [require('../../../assets/sample-jobs/leak.jpg') as ImageSourcePropType, require('../../../assets/sample-jobs/leak-close.jpg') as ImageSourcePropType],
  'job-o2': [require('../../../assets/sample-jobs/ceiling-lights.jpg') as ImageSourcePropType],
  'job-o3': [require('../../../assets/sample-jobs/aircon.jpg') as ImageSourcePropType],
  'job-o4': [require('../../../assets/sample-jobs/sofa.jpg') as ImageSourcePropType],
} : {};

export const previewWorkerJobs: readonly WorkerJob[] = sampleWorkerJobs.map((job, position) => job.stage === 'offer'
  ? { ...job, area: '', priceBasis: 'kael_evidence', productionPriceVerified: true, photos: photos[job.id], photoCount: photos[job.id]?.length ?? job.photoCount, ...(position === 0 ? { preferredVisitLabel: '14:00, Thứ Sáu 25/12' } : {}) }
  : job.stage === 'holding' ? job : { ...job, orderReference: 'NS-MAU0-0000-0000' });
