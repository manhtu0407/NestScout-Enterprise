import { useSampleWorkerJobs } from './use-sample-worker-jobs';
import type { WorkerJob, WorkerJobStage } from './worker-jobs';
import { WorkerJobsScreen } from './worker-jobs-screen';

type Props = { initialStage: WorkerJobStage; onBack: () => void; onAskKael?: () => void; initialJobs?: readonly WorkerJob[] };

export function SampleWorkerJobsScreen({ initialStage, onBack, onAskKael, initialJobs }: Props) {
  const { jobs, perform } = useSampleWorkerJobs(initialJobs);
  return <WorkerJobsScreen sample initialStage={initialStage} jobs={jobs} perform={perform} onBack={onBack} onAskKael={onAskKael} />;
}
