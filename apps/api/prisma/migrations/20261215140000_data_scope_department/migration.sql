-- Thêm phạm vi dữ liệu "DEPARTMENT" (theo phòng ban). Chỉ THÊM giá trị enum: không đổi vai trò/dữ liệu nào hiện có.
ALTER TYPE "DataScope" ADD VALUE IF NOT EXISTS 'DEPARTMENT';
