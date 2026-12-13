// Tên loại báo cáo cũng là giá trị đã lưu trên trình duyệt.
const SCAM_TYPES = Object.freeze([
  "Giả mạo ngân hàng",
  "Mạo danh cơ quan chức năng",
  "Việc nhẹ lương cao",
  "Đầu tư lừa đảo",
  "Trúng thưởng, quà tặng",
  "Lừa đảo tình cảm",
  "Deepfake & chiếm tài khoản",
  "Mua sắm online",
]);

const PHISHING_REPORT_CATEGORY = "Website giả mạo / đánh cắp đăng nhập";
const OTHER_REPORT_CATEGORY = "Khác";
const REPORT_CATEGORIES = Object.freeze([PHISHING_REPORT_CATEGORY, ...SCAM_TYPES, OTHER_REPORT_CATEGORY]);
