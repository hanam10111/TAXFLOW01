/**
 * Văn bản pháp lý MẪU của dịch vụ TaxFlow (điều khoản, quyền riêng tư, cam kết hỗ trợ).
 * ĐÂY LÀ BẢN NHÁP KỸ THUẬT, KHÔNG PHẢI TƯ VẤN PHÁP LÝ: đơn vị vận hành phải để luật sư rà soát/điều chỉnh
 * rồi đặt LEGAL_REVIEWED=1 trước khi bán. Chỗ trống {{...}} lấy từ biến môi trường LEGAL_* / SUPPORT_EMAIL.
 */
export const LEGAL_VERSION = '2026-12-26';
export type LegalKey = 'terms' | 'privacy' | 'sla';
export const LEGAL_KEYS: LegalKey[] = ['terms', 'privacy', 'sla'];

const TERMS = `## 1. Phạm vi
Điều khoản này điều chỉnh việc {{DON_VI}} (sau đây gọi là "Nhà cung cấp") cung cấp phần mềm TaxFlow – nền tảng quản lý công việc kế toán và thuế theo mô hình dịch vụ (SaaS) – cho tổ chức đăng ký sử dụng (sau đây gọi là "Khách hàng"). Khi đăng ký hoặc sử dụng, người đại diện của Khách hàng xác nhận có thẩm quyền chấp nhận điều khoản này thay mặt tổ chức.

## 2. Tài khoản và bảo mật
Khách hàng chịu trách nhiệm về thông tin đăng ký, về việc giữ bí mật thông tin đăng nhập và về mọi hoạt động trong tổ chức của mình, kể cả của nhân viên được Khách hàng mời. Khách hàng phải thông báo ngay cho Nhà cung cấp khi nghi ngờ tài khoản bị xâm nhập. Mỗi người dùng nên có tài khoản riêng; không chia sẻ mật khẩu.

## 3. Dùng thử, gói dịch vụ và thanh toán
Khách hàng có thể được dùng thử miễn phí theo thời hạn hiển thị trong ứng dụng. Gói, hạn mức và giá được hiển thị trong mục "Gói dịch vụ". Thanh toán hiện thực hiện bằng chuyển khoản theo hóa đơn do Nhà cung cấp lập; thuê bao có hiệu lực khi Nhà cung cấp ghi nhận đã nhận tiền. Khi thuê bao hết hạn hoặc quá hạn thanh toán, Khách hàng vẫn xem và xuất được dữ liệu của mình nhưng không thêm mới được cho đến khi gia hạn. Thuế giá trị gia tăng và các khoản thuế/phí khác (nếu có) được ghi trên hóa đơn.

## 4. Dữ liệu của Khách hàng
Dữ liệu Khách hàng nhập hoặc tải lên (hồ sơ doanh nghiệp khách hàng, công việc, tài liệu, nhật ký…) thuộc quyền của Khách hàng. Nhà cung cấp chỉ xử lý dữ liệu đó để cung cấp dịch vụ theo điều khoản này và theo Chính sách bảo mật. Khách hàng bảo đảm có cơ sở hợp pháp để đưa dữ liệu (kể cả dữ liệu của doanh nghiệp, cá nhân là khách hàng của mình) vào hệ thống. Khách hàng có thể xuất dữ liệu bất kỳ lúc nào bằng chức năng sao lưu/xuất của ứng dụng.

## 5. Sử dụng được phép
Không được: truy cập trái phép vào tổ chức khác; dò quét, tấn công hoặc làm quá tải hệ thống; tải lên mã độc; dùng dịch vụ để vi phạm pháp luật hoặc quyền của người khác; bán lại hoặc cho thuê lại dịch vụ khi chưa có thỏa thuận bằng văn bản. Nhà cung cấp có thể tạm ngừng tổ chức vi phạm nghiêm trọng, kèm thông báo lý do.

## 6. Kết quả thuế, AI và OCR chỉ mang tính hỗ trợ
Các kết quả tính thuế, đối chiếu văn bản pháp luật, trích xuất bằng AI/OCR và nhắc hạn trong TaxFlow chỉ hỗ trợ nghiệp vụ. Khách hàng và kế toán viên của Khách hàng chịu trách nhiệm kiểm tra, ký duyệt và nộp hồ sơ thuế; TaxFlow không thay thế tư vấn thuế/pháp lý chuyên nghiệp và không nộp tờ khai thay Khách hàng.

## 7. Sở hữu trí tuệ
Phần mềm, giao diện, tài liệu và nhãn hiệu của TaxFlow thuộc Nhà cung cấp hoặc bên cấp phép. Khách hàng được quyền sử dụng không độc quyền, không chuyển nhượng trong thời hạn thuê bao.

## 8. Mức độ sẵn sàng và hỗ trợ
Nhà cung cấp nỗ lực duy trì dịch vụ ổn định và hỗ trợ theo "Cam kết dịch vụ & hỗ trợ". Bảo trì có kế hoạch sẽ được thông báo trước khi có thể.

## 9. Giới hạn trách nhiệm
Trong phạm vi pháp luật cho phép, Nhà cung cấp không chịu trách nhiệm về thiệt hại gián tiếp, mất lợi nhuận, hoặc hậu quả từ việc Khách hàng nộp hồ sơ thuế dựa trên kết quả chưa được kiểm tra. Tổng mức trách nhiệm (nếu có) không vượt quá số tiền Khách hàng đã trả trong 12 tháng gần nhất, trừ khi hợp đồng riêng quy định khác hoặc pháp luật không cho phép giới hạn.

## 10. Chấm dứt và xóa dữ liệu
Khách hàng có thể ngừng gia hạn bất kỳ lúc nào. Sau khi thuê bao chấm dứt, dữ liệu được giữ {{THOI_HAN_LUU}} ngày để Khách hàng xuất; sau đó được xóa theo Chính sách bảo mật, trừ phần pháp luật yêu cầu phải lưu. Nhà cung cấp có thể chấm dứt khi Khách hàng vi phạm nghiêm trọng hoặc không thanh toán sau thông báo.

## 11. Thay đổi điều khoản
Khi điều khoản thay đổi, phiên bản mới có số hiệu mới và được thông báo cho quản trị viên của Khách hàng; tiếp tục sử dụng sau ngày hiệu lực nghĩa là chấp nhận bản mới.

## 12. Luật áp dụng và liên hệ
Điều khoản này áp dụng pháp luật Việt Nam. Tranh chấp được ưu tiên giải quyết bằng thương lượng; nếu không được thì do tòa án có thẩm quyền tại nơi Nhà cung cấp đặt trụ sở giải quyết. Liên hệ: {{EMAIL_HO_TRO}} – {{DIA_CHI}}.`;

const PRIVACY = `## 1. Ai là ai
Với dữ liệu về doanh nghiệp, cá nhân là khách hàng của Khách hàng (văn phòng kế toán) mà Khách hàng đưa vào TaxFlow, **Khách hàng là bên kiểm soát dữ liệu**, còn {{DON_VI}} ("Nhà cung cấp") là **bên xử lý dữ liệu** theo chỉ dẫn của Khách hàng. Với dữ liệu tài khoản của chính người dùng (họ tên, email, nhật ký đăng nhập), Nhà cung cấp là bên kiểm soát và xử lý để vận hành dịch vụ.

## 2. Dữ liệu chúng tôi xử lý
Tài khoản: họ tên, email, mật khẩu (chỉ lưu dạng băm, không đọc lại được), vai trò, phiên đăng nhập, địa chỉ IP và trình duyệt trong nhật ký bảo mật. Nghiệp vụ: hồ sơ doanh nghiệp khách hàng (mã số thuế, địa chỉ, người liên hệ), công việc, tài liệu tải lên, bình luận, nhật ký hoạt động. Thanh toán: số hóa đơn, số tiền, trạng thái; chúng tôi không lưu số thẻ hay mật khẩu ngân hàng.

## 3. Mục đích và cơ sở
Cung cấp, bảo mật, hỗ trợ và lập hóa đơn dịch vụ; gửi thông báo nghiệp vụ (nhắc hạn, duyệt việc) và thông báo hệ thống; ngăn chặn lạm dụng. Chúng tôi không bán dữ liệu và không dùng dữ liệu Khách hàng để quảng cáo. Việc xử lý dựa trên hợp đồng dịch vụ và sự đồng ý/chỉ dẫn của Khách hàng, và phù hợp quy định pháp luật về bảo vệ dữ liệu cá nhân của Việt Nam (Nghị định 13/2023/NĐ-CP và văn bản thay thế/hướng dẫn).

## 4. Chia sẻ và bên xử lý phụ
Dữ liệu chỉ được chia sẻ khi cần để vận hành: nhà cung cấp máy chủ/lưu trữ, dịch vụ gửi email, và (chỉ khi Khách hàng bật) dịch vụ AI/OCR bên ngoài. Danh sách bên xử lý phụ hiện hành: {{BEN_XU_LY_PHU}}. Dữ liệu cũng có thể được cung cấp cho cơ quan nhà nước có thẩm quyền khi pháp luật yêu cầu.

## 5. Bảo mật
Mật khẩu băm Argon2; kết nối mã hóa HTTPS; mỗi tổ chức được cách ly dữ liệu; phân quyền theo vai trò; nhật ký hoạt động không thể sửa/xóa trong thời gian sử dụng dịch vụ (chỉ bị xóa cùng toàn bộ dữ liệu khi tổ chức được xóa vĩnh viễn); sao lưu định kỳ; khóa tài khoản khi đăng nhập sai nhiều lần; xác thực hai lớp tùy chọn. Không có hệ thống nào an toàn tuyệt đối; khi xảy ra sự cố ảnh hưởng dữ liệu, chúng tôi thông báo cho Khách hàng không chậm trễ theo quy trình ứng phó sự cố.

## 6. Thời gian lưu và xóa
Dữ liệu được lưu trong thời gian thuê bao. Sau khi chấm dứt, dữ liệu được giữ {{THOI_HAN_LUU}} ngày để Khách hàng xuất rồi xóa; bản sao lưu hết hạn luân phiên theo chu kỳ sao lưu. Hóa đơn và nhật ký phục vụ nghĩa vụ kế toán/pháp lý được lưu theo thời hạn luật định.

## 7. Quyền của chủ thể dữ liệu và của Khách hàng
Khách hàng và cá nhân có quyền được biết, truy cập, chỉnh sửa, xuất, hạn chế, phản đối xử lý và yêu cầu xóa dữ liệu của mình theo quy định. Người dùng xuất dữ liệu bằng chức năng sao lưu/xuất; mọi yêu cầu khác gửi {{EMAIL_HO_TRO}} hoặc tạo phiếu hỗ trợ. Với dữ liệu cá nhân của khách hàng của Khách hàng, vui lòng liên hệ trực tiếp Khách hàng; chúng tôi hỗ trợ Khách hàng đáp ứng yêu cầu đó.

## 8. Cookie
Chúng tôi dùng cookie cần thiết để đăng nhập (cookie phiên, HttpOnly). Chúng tôi không dùng cookie quảng cáo hay theo dõi bên thứ ba.

## 9. Trẻ em
Dịch vụ dành cho tổ chức và nhân sự kế toán, không hướng tới trẻ em.

## 10. Thay đổi và liên hệ
Chính sách có số hiệu phiên bản; thay đổi quan trọng sẽ được thông báo cho quản trị viên của Khách hàng. Liên hệ về dữ liệu cá nhân: {{EMAIL_HO_TRO}} – {{DIA_CHI}}.`;

const SLA = `## 1. Kênh hỗ trợ
Gửi phiếu trong ứng dụng (mục "Hỗ trợ") hoặc email {{EMAIL_HO_TRO}}. Giờ hỗ trợ: {{GIO_HO_TRO}}. Ngoài giờ, phiếu được tiếp nhận và xử lý vào ngày làm việc kế tiếp.

## 2. Mục tiêu phản hồi lần đầu (trong giờ hỗ trợ)
- Khẩn cấp (hệ thống không dùng được, nghi lộ dữ liệu): trong 2 giờ.
- Cao (mất một chức năng chính, không có cách khác): trong 4 giờ.
- Bình thường (lỗi nhỏ, câu hỏi sử dụng): trong 1 ngày làm việc.
- Thấp (góp ý tính năng): trong 3 ngày làm việc.
Đây là mục tiêu nỗ lực, không phải cam kết bồi thường, trừ khi hợp đồng riêng có quy định.

## 3. Mức độ sẵn sàng
Mục tiêu sẵn sàng hằng tháng của dịch vụ: {{MUC_TIEU_SAN_SANG}} (không tính bảo trì có thông báo và sự cố ngoài tầm kiểm soát như mất mạng/điện của nhà cung cấp hạ tầng). Tình trạng dịch vụ được kiểm tra liên tục bằng điểm kiểm tra sức khỏe của hệ thống.

## 4. Sao lưu và khôi phục
Dữ liệu được sao lưu hằng đêm và được diễn tập khôi phục định kỳ. Mục tiêu mất dữ liệu tối đa (RPO): 24 giờ; mục tiêu thời gian khôi phục (RTO): trong 1 ngày làm việc kể từ khi xác định sự cố. Khách hàng nên tự xuất bản sao dữ liệu quan trọng định kỳ.

## 5. Sự cố
Khi có sự cố ảnh hưởng nhiều khách hàng, chúng tôi thông báo qua email tới quản trị viên và cập nhật tiến độ đến khi khắc phục; sau đó gửi tóm tắt nguyên nhân khi được yêu cầu.

## 6. Ngoài phạm vi
Hỗ trợ không bao gồm tư vấn thuế/kế toán, nhập liệu hộ, hay sửa lỗi do dữ liệu/cấu hình của Khách hàng; những việc này có thể được báo giá riêng.`;

const BODY: Record<LegalKey, { title: string; text: string }> = {
  terms: { title: 'Điều khoản sử dụng dịch vụ', text: TERMS },
  privacy: { title: 'Chính sách bảo mật & xử lý dữ liệu cá nhân', text: PRIVACY },
  sla: { title: 'Cam kết dịch vụ & hỗ trợ', text: SLA },
};

const ENV: Record<string, [string, string | undefined]> = {
  DON_VI: ['LEGAL_COMPANY_NAME', undefined],
  DIA_CHI: ['LEGAL_ADDRESS', undefined],
  EMAIL_HO_TRO: ['SUPPORT_EMAIL', undefined],
  THOI_HAN_LUU: ['LEGAL_RETENTION_DAYS', '30'],
  GIO_HO_TRO: ['SUPPORT_HOURS', undefined],
  MUC_TIEU_SAN_SANG: ['SLA_UPTIME_TARGET', undefined],
  BEN_XU_LY_PHU: ['LEGAL_SUBPROCESSORS', undefined],
};
/** Tên biến môi trường BẮT BUỘC khai báo trước khi bán (mỗi chỗ trống không có mặc định). */
export const LEGAL_REQUIRED_ENV = Object.values(ENV).filter(([, d]) => d === undefined).map(([k]) => k);

export function legalMissing(env: NodeJS.ProcessEnv = process.env): string[] {
  return LEGAL_REQUIRED_ENV.filter((k) => !env[k]?.trim());
}
export function legalReviewed(env: NodeJS.ProcessEnv = process.env) { return env.LEGAL_REVIEWED === '1'; }

export function renderLegal(key: LegalKey, env: NodeJS.ProcessEnv = process.env) {
  const b = BODY[key];
  const text = b.text.replace(/\{\{([A-Z_]+)\}\}/g, (_m, name: string) => {
    const [envKey, def] = ENV[name] ?? [name, undefined];
    return env[envKey]?.trim() || def || `[CHƯA KHAI BÁO ${envKey}]`;
  });
  const missing = legalMissing(env);
  return { key, title: b.title, version: LEGAL_VERSION, text, reviewed: legalReviewed(env), complete: missing.length === 0, missing };
}
