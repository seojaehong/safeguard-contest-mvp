export const CONTACT_EMAIL = "jaehong@safeclaw.kr";

const body = ["문의 내용:", "", "", "어느 화면에서 있었던 일인가요? (선택)", "", "주민등록번호·계좌번호·작업자 명부는 적지 말아 주세요."].join("\r\n");

/** 제목과 안내가 채워진 문의 메일 주소 */
export const CONTACT_MAILTO = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("[SafeClaw] 문의·의견")}&body=${encodeURIComponent(body)}`;
