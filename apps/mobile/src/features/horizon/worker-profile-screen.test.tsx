import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { WorkflowError, type WorkerQualificationRecord } from '@/features/shared';

import { otherServiceChecks, sampleWorkerProfileView, workerProfileTabForSidebarId, type WorkerProfileView } from './worker-profile';
import { WorkerProfileScreen } from './worker-profile-screen';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));

const profile: WorkerProfileView = { ...sampleWorkerProfileView };

async function setup(overrides: { tab?: 'profile' | 'areas' | 'reviews'; profile?: WorkerProfileView | null; qualification?: WorkerQualificationRecord | null; perform?: jest.Mock } = {}) {
  const perform = overrides.perform ?? jest.fn().mockResolvedValue('Đã lưu.');
  const onBack = jest.fn();
  const view = await render(
    <WorkerProfileScreen initialTab={overrides.tab ?? 'profile'} profile={overrides.profile === undefined ? profile : overrides.profile} qualification={overrides.qualification ?? null} fallbackName="Tên mặc định" perform={perform} onBack={onBack} />,
  );
  return { perform, onBack, view };
}

async function openCreation() {
  await fireEvent.press(screen.getByLabelText('Tạo hồ sơ nghề'));
}

async function openEditing() {
  await fireEvent.press(screen.getByLabelText('Chỉnh sửa hồ sơ nghề'));
}

test('the three profile entries in the worker sidebar open their own tab', () => {
  expect(workerProfileTabForSidebarId('worker-profile')).toBe('profile');
  expect(workerProfileTabForSidebarId('worker-areas')).toBe('areas');
  expect(workerProfileTabForSidebarId('worker-reviews')).toBe('reviews');
  expect(workerProfileTabForSidebarId('worker-earnings')).toBeNull();
});

test('a saved profile shows the name, its visibility and certificate statuses', async () => {
  await setup();
  expect(screen.getByText('Minh Anh')).toBeTruthy();
  expect(screen.getByText('Chưa công khai')).toBeTruthy();
  await openEditing();
  const pending = profile.documents.filter(item => item.status === 'pending').length + profile.certificates.filter(item => item.status === 'pending').length;
  expect(screen.getAllByText('Đang chờ xác minh')).toHaveLength(pending);
  expect(screen.getByText('Chưa được chấp nhận')).toBeTruthy();
  expect(screen.getByLabelText(`Tải chứng chỉ. Đã có ${profile.certificates.length} trên 10`)).toBeTruthy();
  expect(screen.queryByText(/Dữ liệu mẫu/)).toBeNull();
});

test('creating a profile starts from the account name, defers photos, validates the fields and sends the trimmed draft', async () => {
  const { perform } = await setup({ profile: null });
  await openCreation();
  expect(screen.getByDisplayValue('Tên mặc định')).toBeTruthy();
  expect(screen.getByText('Lưu thông tin nghề trước, sau đó bạn tải được giấy tờ và ảnh công việc.')).toBeTruthy();
  expect(screen.queryByLabelText(/^Tải ảnh công việc\./)).toBeNull();
  await fireEvent.press(screen.getByLabelText('Lưu hồ sơ nghề'));
  expect(screen.getByText('Nhập tên hiển thị, nghề và khu vực chính.')).toBeTruthy();
  expect(perform).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Nghề chính'), ' Thợ điện ');
  await fireEvent.changeText(screen.getByLabelText('Khu vực chính'), 'Quận 3');
  await fireEvent.changeText(screen.getByLabelText('Số năm kinh nghiệm'), 'abc');
  await fireEvent.press(screen.getByLabelText('Lưu hồ sơ nghề'));
  expect(screen.getByText('Số năm kinh nghiệm là số từ 0 đến 80.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Số năm kinh nghiệm'), '4');
  await fireEvent.changeText(screen.getByLabelText('Thêm kỹ năng'), 'Thay vòi, Lắp đèn, Thay vòi');
  await fireEvent.press(screen.getByLabelText('Lưu hồ sơ nghề'));
  await waitFor(() => expect(perform).toHaveBeenCalledWith({
    type: 'save',
    draft: { name: 'Tên mặc định', trade: 'Thợ điện', area: 'Quận 3', experienceYears: 4, about: '', skills: ['Thay vòi', 'Lắp đèn'] },
  }));
});

test('an unchanged form closes without asking and a changed one is discarded only after confirmation without saving', async () => {
  const { perform } = await setup();
  await openEditing();
  await fireEvent.press(screen.getByLabelText('Đóng bảng chỉnh sửa'));
  await waitFor(() => expect(screen.queryByLabelText('Lưu hồ sơ nghề')).toBeNull());
  await openEditing();
  await fireEvent.changeText(screen.getByLabelText('Thêm kỹ năng'), 'Sơn tường');
  await fireEvent.press(screen.getByLabelText('Đóng bảng chỉnh sửa'));
  expect(screen.getByText('Bỏ thay đổi chưa lưu?')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Bỏ thay đổi'));
  await waitFor(() => expect(screen.queryByLabelText('Đóng bảng chỉnh sửa')).toBeNull());
  await openEditing();
  await fireEvent.changeText(screen.getByLabelText('Nghề chính'), 'Thợ khác');
  await fireEvent.press(screen.getByLabelText('Đóng bảng chỉnh sửa'));
  await fireEvent.press(screen.getByLabelText('Bỏ thay đổi'));
  await waitFor(() => expect(screen.queryByLabelText('Đóng bảng chỉnh sửa')).toBeNull());
  expect(screen.getByText('Thợ điện nước · 6 năm kinh nghiệm')).toBeTruthy();
  expect(perform).not.toHaveBeenCalled();
});

test('a refused save keeps the form open and explains why', async () => {
  const perform = jest.fn().mockRejectedValue(new WorkflowError('invalid'));
  await setup({ profile: null, perform });
  await openCreation();
  await fireEvent.changeText(screen.getByLabelText('Nghề chính'), 'Thợ điện');
  await fireEvent.changeText(screen.getByLabelText('Khu vực chính'), 'Quận 3');
  await fireEvent.changeText(screen.getByLabelText('Số năm kinh nghiệm'), '4');
  await fireEvent.press(screen.getByLabelText('Lưu hồ sơ nghề'));
  await waitFor(() => expect(screen.getByText('Thông tin chưa hợp lệ. Kiểm tra lại nhé.')).toBeTruthy());
  expect(screen.getByLabelText('Lưu hồ sơ nghề')).toBeTruthy();
});

test('skills are added with Enter, removed by their tag and saved in the stored format, then the form closes with the result', async () => {
  const { perform } = await setup({ profile: { ...profile, skills: ['Thay vòi'] } });
  await openEditing();
  await fireEvent.changeText(screen.getByLabelText('Thêm kỹ năng'), 'Lắp đèn');
  await fireEvent(screen.getByLabelText('Thêm kỹ năng'), 'submitEditing');
  expect(screen.getByLabelText('Xoá kỹ năng Lắp đèn')).toBeTruthy();
  expect(screen.getByLabelText('Thêm kỹ năng').props.value).toBe('');
  await fireEvent.press(screen.getByLabelText('Xoá kỹ năng Thay vòi'));
  expect(screen.queryByLabelText('Xoá kỹ năng Thay vòi')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Thêm kỹ năng'), 'Vệ sinh máy lạnh');
  await fireEvent.press(screen.getByLabelText('Lưu hồ sơ nghề'));
  await waitFor(() => expect(perform).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({ skills: ['Lắp đèn', 'Vệ sinh máy lạnh'] }) })));
  await waitFor(() => expect(screen.queryByLabelText('Lưu hồ sơ nghề')).toBeNull());
  expect(screen.getByText('Đã lưu.')).toBeTruthy();
});

test('a listed certificate is removed by id', async () => {
  const { perform } = await setup();
  await openEditing();
  await fireEvent.press(screen.getByLabelText('Xóa chứng chỉ Chứng chỉ an toàn điện'));
  expect(perform).not.toHaveBeenCalled();
  expect(screen.getByText('Gỡ "Chứng chỉ an toàn điện"?')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Gỡ'));
  await waitFor(() => expect(perform).toHaveBeenCalledWith({ type: 'removeCertificate', id: 'c1' }));
});

test('a full qualification slot offers no more uploads', async () => {
  const certificates = Array.from({ length: 10 }, (_, index) => ({ id: `c${index}`, title: `Chứng chỉ ${index}`, status: 'pending' as const, statusLabel: 'Đang chờ xác minh' }));
  await setup({ profile: { ...profile, certificates } });
  await openEditing();
  expect(screen.queryByLabelText(/^Tải chứng chỉ\./)).toBeNull();
  expect(screen.getByText('Đã đủ 10 tệp. Xóa bớt để tải thêm.')).toBeTruthy();
});

test('the areas tab shows the saved coverage and saves a new radius', async () => {
  const { perform } = await setup({ tab: 'areas' });
  expect(screen.getByText('Bán kính 5 km')).toBeTruthy();
  expect(screen.getByText('Dịch vụ nhận · 3/7')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Bán kính 10 km'));
  await waitFor(() => expect(perform).toHaveBeenCalledWith({ type: 'coverage', radiusKm: 10, serviceIds: ['electric', 'water', 'aircon'] }));
  expect(screen.getByText('Bán kính 10 km')).toBeTruthy();
});

test('the worker services match the customer services in name and order', async () => {
  await setup({ tab: 'areas' });
  const switches = screen.getAllByLabelText(/^Nhận việc /).map(item => item.props.accessibilityLabel);
  expect(switches).toEqual(['Sửa điện', 'Sửa nước', 'Máy lạnh', 'Vệ sinh nhà', 'Vệ sinh sofa', 'Lắp đặt & sửa chữa nhỏ', 'Dịch vụ khác'].map(label => `Nhận việc ${label}`));
});

test('painting counts as minor repairs and both are dropped when that service is turned off', async () => {
  const { perform } = await setup({ tab: 'areas', profile: { ...profile, serviceIds: ['electric', 'minor-repair', 'paint'] } });
  expect(screen.getByText('Dịch vụ nhận · 2/7')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Nhận việc Lắp đặt & sửa chữa nhỏ'));
  await waitFor(() => expect(perform).toHaveBeenCalledWith({ type: 'coverage', radiusKm: 5, serviceIds: ['electric'] }));
});

test('switching a service saves the new list and a refusal restores the saved state', async () => {
  const perform = jest.fn().mockRejectedValue(new WorkflowError('rejected'));
  await setup({ tab: 'areas', perform });
  await fireEvent.press(screen.getByLabelText('Nhận việc Vệ sinh sofa'));
  await waitFor(() => expect(perform).toHaveBeenCalledWith({ type: 'coverage', radiusKm: 5, serviceIds: ['electric', 'water', 'aircon', 'sofa'] }));
  await waitFor(() => expect(screen.getByText('Dịch vụ nhận · 3/7')).toBeTruthy());
  expect(screen.getByText('Bước này không còn khả dụng. Làm mới nhé.')).toBeTruthy();
});

test('turning on Dịch vụ khác makes Kael ask first and saves only after both answers are yes', async () => {
  const { perform } = await setup({ tab: 'areas' });
  await fireEvent.press(screen.getByLabelText('Nhận việc Dịch vụ khác'));
  expect(perform).not.toHaveBeenCalled();
  expect(screen.getByText('Kael cần hỏi bạn trước khi nhận Dịch vụ khác')).toBeTruthy();
  expect(screen.getByLabelText('Xác nhận và nhận Dịch vụ khác').props.accessibilityState.disabled).toBe(true);
  const [skillCheck, flexibleCheck] = otherServiceChecks;
  await fireEvent.press(screen.getByLabelText(`Có, tôi đảm bảo. ${skillCheck?.question}`));
  expect(screen.getByLabelText('Xác nhận và nhận Dịch vụ khác').props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByLabelText(`Có, tôi đảm bảo. ${flexibleCheck?.question}`));
  await fireEvent.press(screen.getByLabelText('Xác nhận và nhận Dịch vụ khác'));
  await waitFor(() => expect(perform).toHaveBeenCalledWith({ type: 'coverage', radiusKm: 5, serviceIds: ['electric', 'water', 'aircon', 'other'] }));
});

test('an unsure answer or declining leaves Dịch vụ khác unsaved', async () => {
  const { perform } = await setup({ tab: 'areas' });
  await fireEvent.press(screen.getByLabelText('Nhận việc Dịch vụ khác'));
  await fireEvent.press(screen.getByLabelText(`Chưa chắc. ${otherServiceChecks[0]?.question}`));
  expect(screen.getByLabelText('Xác nhận và nhận Dịch vụ khác').props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByLabelText('Không nhận Dịch vụ khác'));
  expect(screen.queryByText('Kael cần hỏi bạn trước khi nhận Dịch vụ khác')).toBeNull();
  expect(perform).not.toHaveBeenCalled();
});

test('areas and reviews ask a worker without a profile to create one first', async () => {
  await setup({ tab: 'areas', profile: null });
  expect(screen.getByText('Chưa có hồ sơ nghề')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Tạo hồ sơ nghề'));
  expect(screen.getByLabelText('Lưu hồ sơ nghề')).toBeTruthy();
});

test('the reviews tab shows the rating only with enough reviews and lists them', async () => {
  await setup({ tab: 'reviews' });
  expect(screen.getByText('4,8')).toBeTruthy();
  expect(screen.getByLabelText('Điểm trung bình: 4,8 trên 5 sao')).toBeTruthy();
  expect(screen.getByText('Đúng giờ')).toBeTruthy();
  expect(screen.getByText('Làm nhanh, dọn sạch sau khi xong.')).toBeTruthy();
});

test('too few reviews hide the rating and the strengths, and no reviews say so', async () => {
  const { view, perform, onBack } = await setup({ tab: 'reviews', profile: { ...profile, reviewCount: 1, reviews: profile.reviews.slice(0, 1) } });
  expect(screen.getByText('Chưa đủ')).toBeTruthy();
  expect(screen.queryByText('4,8')).toBeNull();
  expect(screen.getByLabelText('Đã có 1 trên 3 đánh giá cần để hiện điểm')).toBeTruthy();
  expect(screen.getByText('Còn 2 đánh giá nữa để hiện điểm cho khách xem.')).toBeTruthy();
  expect(screen.getByText(/ít nhất 3 đánh giá/)).toBeTruthy();
  expect(screen.getByText(/Chị Ngọc/)).toBeTruthy();
  await view.rerender(<WorkerProfileScreen initialTab="reviews" profile={{ ...profile, reviewCount: 0, strengths: [], reviews: [] }} qualification={null} fallbackName="Tên mặc định" perform={perform} onBack={onBack} />);
  expect(screen.getByText('Chưa có nhận xét nào.')).toBeTruthy();
});

const qualified = (patch: Partial<WorkerQualificationRecord>): WorkerQualificationRecord => ({
  status: 'incomplete', reason: null, profile_version: 1, submitted_at: null, decided_at: null, missing_items: [], can_submit: true, work_available: false, ...patch,
});

test('a rejected worker sees the reason and can resubmit', async () => {
  const { perform } = await setup({ qualification: qualified({ status: 'rejected', reason: 'Ảnh giấy tờ bị mờ' }) });
  expect(screen.getByText('Ảnh giấy tờ bị mờ')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Gửi lại xét duyệt'));
  expect(perform).toHaveBeenCalledWith({ type: 'submitQualification' });
});

test('a system invalidation reason is shown in the app language', async () => {
  await setup({ qualification: qualified({ status: 'incomplete', reason: 'Profile changed; submit again for review' }) });
  expect(screen.getByText('Hồ sơ đã thay đổi. Hãy gửi xét duyệt lại.')).toBeTruthy();
  expect(screen.queryByText(/Bạn có thể bật nhận việc/)).toBeNull();
  expect(screen.queryByText('Profile changed; submit again for review')).toBeNull();
});

test('a pending, approved or suspended worker cannot submit, and an incomplete profile blocks submission', async () => {
  const view = await setup({ qualification: qualified({ status: 'pending_review' }) });
  expect(screen.queryByLabelText('Gửi xét duyệt')).toBeNull();
  await view.view.rerender(<WorkerProfileScreen initialTab="profile" profile={profile} qualification={qualified({ status: 'suspended', reason: 'Khiếu nại' })} fallbackName="" perform={view.perform} onBack={view.onBack} />);
  expect(screen.queryByLabelText('Gửi lại xét duyệt')).toBeNull();
  expect(screen.getByText('Khiếu nại')).toBeTruthy();
  await view.view.rerender(<WorkerProfileScreen initialTab="profile" profile={profile} qualification={qualified({ can_submit: false })} fallbackName="" perform={view.perform} onBack={view.onBack} />);
  await fireEvent.press(screen.getByLabelText('Gửi xét duyệt'));
  expect(view.perform).not.toHaveBeenCalled();
});
