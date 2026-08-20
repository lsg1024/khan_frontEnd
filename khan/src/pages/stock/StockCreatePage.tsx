import { useState, useEffect, useCallback } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { orderApi } from "../../../libs/api/orderApi";
import { stockApi } from "../../../libs/api/stockApi";
import { storeApi } from "../../../libs/api/storeApi";
import { factoryApi } from "../../../libs/api/factoryApi";
import { materialApi } from "../../../libs/api/materialApi";
import { colorApi } from "../../../libs/api/colorApi";
import { goldHarryApi } from "../../../libs/api/goldHarryApi";
import { assistantStoneApi } from "../../../libs/api/assistantStoneApi";
import { productApi } from "../../../libs/api/productApi";
import { useErrorHandler } from "../../utils/errorHandler";
import { useSearchModal } from "../../hooks/useSearchModal";
import { usePreviousRowCopy } from "../../hooks/usePreviousRowCopy";
import { useStoneInfoManager } from "../../hooks/useStoneInfoManager";
import { useToast } from "../../components/common/toast/Toast";
import { getLocalDate } from "../../utils/dateUtils";
import type { PastOrderDto } from "../../types/orderDto";
import type { Product, ProductDto } from "../../types/productDto";
import type { FactorySearchDto } from "../../types/factoryDto";
import type { StockOrderRows, StockCreateRequest } from "../../types/stockDto";
import StockTable from "../../components/common/stock/StockTable";
import FactorySearch from "../../components/common/factory/FactorySearch";
import ProductSearch from "../../components/common/product/ProductSearch";
import PastOrderHistory from "../../components/common/order/PastOrderHistory";
import ProductInfoSection from "../../components/common/product/ProductInfoSection";
import { calculateStoneDetails } from "../../utils/calculateStone";
import { transformProductStones } from "../../utils/productTransformations";
import { handleApiSubmit } from "../../utils/apiSubmitHandler";
import { syncStockWeightFields } from "../../utils/stockWeightSync";
import type { MaterialDto } from "../../types/materialDto";
import type { ColorDto } from "../../types/colorDto";
import type { AssistantStoneDto } from "../../types/AssistantStoneDto";
import type { goldHarryResponse as GoldHarryDto } from "../../types/goldHarryDto";
import "../../styles/pages/stock/StockCreatePage.css";

type UpdateMode = "normal" | "return" | "expact";

const MODE_TO_STATUS = {
	normal: "NORMAL",
	return: "RETURN",
	expact: "EXPACT",
} as const satisfies Record<UpdateMode, "NORMAL" | "RETURN" | "EXPACT">;

export const StockCreatePage = () => {
	const { handleError } = useErrorHandler();
	const { showToast } = useToast();
	const { mode } = useParams<{
		mode: UpdateMode;
	}>();
	const [searchParams] = useSearchParams();

	// 재고 행 데이터
	const [stockRows, setStockRows] = useState<StockOrderRows[]>([]);
	const orderStatus = MODE_TO_STATUS[mode as UpdateMode]; // api 상태값으로 사용

	// 검색 모달 상태 - 커스텀 훅 사용
	const factoryModal = useSearchModal();
	const productModal = useSearchModal();

	// 본인 거래처 정보 (id: 1)
	const [defaultStore, setDefaultStore] = useState<{
		storeId: string;
		storeName: string;
		grade: string;
		goldHarryLoss: string;
	} | null>(null);

	// 드롭다운 데이터
	const [materials, setMaterials] = useState<MaterialDto[]>([]);
	const [colors, setColors] = useState<ColorDto[]>([]);
	const [assistantStones, setAssistantStones] = useState<AssistantStoneDto[]>(
		[]
	);
	const [goldHarries, setGoldHarries] = useState<GoldHarryDto[]>([]);

	// 상품 상세 정보 관련 state
	const [currentProductDetail, setCurrentProductDetail] =
		useState<Product | null>(null);

	// 과거 주문 데이터 관련 state
	const [pastOrdersCache, setPastOrdersCache] = useState<
		Map<string, PastOrderDto[]>
	>(new Map());
	const [currentDisplayedPastOrders, setCurrentDisplayedPastOrders] = useState<
		PastOrderDto[]
	>([]);

	// 진행 중인 API 호출 추적 (중복 방지용)
	const [pendingRequests, setPendingRequests] = useState<Set<string>>(
		new Set()
	);

	const [loading, setLoading] = useState(false);

	const currentDate = getLocalDate();

	// 전역 주문일 (모든 재고 행에 공통 적용)
	const [globalOrderDate, setGlobalOrderDate] = useState<string>(currentDate);

	const handleGlobalOrderDateChange = (newDate: string) => {
		setGlobalOrderDate(newDate);
		setStockRows((prevRows) =>
			prevRows.map((row) => ({
				...row,
				createAt: newDate,
			}))
		);
	};

	// 과거 주문 데이터 가져오기
	const fetchPastOrders = async (
		storeId: string,
		productId: string,
		materialName: string
	) => {
		const cacheKey = `${storeId}-${productId}-${materialName}`;
		if (pastOrdersCache.has(cacheKey)) {
			setCurrentDisplayedPastOrders(pastOrdersCache.get(cacheKey) || []);
			return;
		}

		try {
			const response = await orderApi.getPastOrders(
				parseInt(storeId),
				parseInt(productId),
				materialName
			);
			if (response.success && response.data) {
				setPastOrdersCache((prev) =>
					new Map(prev).set(cacheKey, response.data!)
				);
				setCurrentDisplayedPastOrders(response.data);
			}
		} catch (err) {
			handleError(err);
		} finally {
			pendingRequests.delete(cacheKey);
			setPendingRequests(new Set(pendingRequests));
		}
	};

	// 재고 행 데이터 업데이트
	const updateStockRow = useCallback(
		(id: string, field: keyof StockOrderRows, value: unknown) => {
			setStockRows((prevRows) => {
				return prevRows.map((row) => {
					if (row.id === id) {
						const {
							storeId: prevStore,
							productId: prevProduct,
							materialName: prevMaterial,
						} = row;

						// 무게 필드 동기화 유틸 적용 (총중량 = 금중량 + 알중량 항등식 유지,
						// 재질 변경 시 금중량 재계산, 알중량 set 시 총중량 자동 채움).
						const updatedRow = {
							...row,
							...syncStockWeightFields(row, field, value),
						};

						const {
							storeId: nextStore,
							productId: nextProduct,
							materialName: nextMaterial,
						} = updatedRow;

						const isAllPresent = nextStore && nextProduct && nextMaterial;
						const isChanged =
							prevStore !== nextStore ||
							prevProduct !== nextProduct ||
							prevMaterial !== nextMaterial;

						if (isAllPresent && isChanged) {
							fetchPastOrders(nextStore, nextProduct, nextMaterial);
						}

						return updatedRow;
					}
					return row;
				});
			});
		},
		[pastOrdersCache]
	); // fetchPastOrders도 useCallback 처리가 되어있어야 안전합니다.

	// 이전 행 복사 기능 - 커스텀 훅 사용
	const { handleRequiredFieldClick } = usePreviousRowCopy(
		stockRows,
		updateStockRow
	);

	// 스톤 정보 관리 - 커스텀 훅 사용
	const { openStoneInfoManager } = useStoneInfoManager({
		rows: stockRows,
		updateRow: updateStockRow,
		urlType: "stock",
		stoneWeightAsString: true,
	});

	// 상품 상세 정보 가져오기
	const fetchProductDetail = async (
		productId: string
	): Promise<Product | null> => {
		try {
			const response = await productApi.getProduct(productId);

			if (response.success && response.data) {
				return response.data;
			}

			return null;
		} catch {
			return null;
		}
	};

	// 필수 선택 순서 체크 함수들
	const checkProductSelected = (rowId: string): boolean => {
		const row = stockRows.find((r) => r.id === rowId);
		return !!(row?.productId && row?.productName);
	};

	const checkMaterialSelected = (rowId: string): boolean => {
		const row = stockRows.find((r) => r.id === rowId);
		return !!(row?.materialId && row?.materialName);
	};

	// 필수 선택 순서 체크 및 알림 (거래처는 자동 설정되므로 체크 불필요)
	const validateSequence = (
		rowId: string,
		currentStep: "product" | "material" | "other" | "color"
	): boolean => {
		if (currentStep === "material" && !checkProductSelected(rowId)) {
			showToast("모델번호를 먼저 선택해주세요.", "warning", 3000);
			openProductSearch(rowId);
			return false;
		}

		if (currentStep === "other" && !checkProductSelected(rowId)) {
			showToast("모델번호를 먼저 선택해주세요.", "warning", 3000);
			openProductSearch(rowId);
			return false;
		}

		if (currentStep === "other" && !checkMaterialSelected(rowId)) {
			showToast("재질을 먼저 선택해주세요.", "warning", 3000);
			const materialSelect = document.querySelector(
				`[data-row-id="${rowId}"][data-field="material"]`
			) as HTMLSelectElement;
			if (materialSelect) {
				materialSelect.focus();
			}
			return false;
		}
		return true;
	};

	const isRowInputEnabled = (currentIndex: number): boolean => {
		if (currentIndex === 0) return true; // 첫 번째 행은 항상 입력 가능

		// 바로 직전 행의 필수값이 완성되어 있으면 입력 가능
		const prevRow = stockRows[currentIndex - 1];
		return !!(
			prevRow &&
			prevRow.storeId &&
			prevRow.productId &&
			prevRow.materialId &&
			prevRow.colorId
		);
	};

	// productId가 있을 때 상품 상세 정보 업데이트
	const updateProductDetail = async (
		productId?: string,
		rowId?: string,
		overrideGrade?: string
	) => {
		if (!productId) {
			setCurrentProductDetail(null);
			return;
		}

		const productDetail = await fetchProductDetail(productId);
		setCurrentProductDetail(productDetail);

		if (productDetail && rowId) {
			const targetRow = stockRows.find((row) => row.id === rowId);
			if (!targetRow) return;

			// overrideGrade가 있으면 사용, 없으면 현재 row의 grade 사용
			const storeGrade = overrideGrade || targetRow.grade || "1";
			const policyGrade = `GRADE_${storeGrade}`;

			// 상품 기본 정보 업데이트
			updateStockRow(rowId, "productId", productDetail.productId);
			updateStockRow(rowId, "productName", productDetail.productName);
			updateStockRow(
				rowId,
				"productFactoryName",
				productDetail.productFactoryName || ""
			);
			updateStockRow(rowId, "factoryId", productDetail.factoryId);
			updateStockRow(rowId, "factoryName", productDetail.factoryName);

			// Classification과 SetType 정보
			updateStockRow(
				rowId,
				"classificationId",
				productDetail.classificationDto?.classificationId || ""
			);
			updateStockRow(
				rowId,
				"classificationName",
				productDetail.classificationDto?.classificationName || ""
			);
			updateStockRow(
				rowId,
				"setTypeId",
				productDetail.setTypeDto?.setTypeId || ""
			);
			updateStockRow(
				rowId,
				"setTypeName",
				productDetail.setTypeDto?.setTypeName || ""
			);

			let productLaborCost = 0;
			let matchingColorName = "";
			for (const priceGroup of productDetail.productWorkGradePolicyGroupDto) {
				const matchingPolicy = priceGroup.policyDtos?.find(
					(policy) => policy.grade === policyGrade
				);
				if (matchingPolicy) {
					productLaborCost = matchingPolicy.laborCost || 0;
					matchingColorName = priceGroup.colorName;
					break;
				}
			}

			// 상품 단가 설정
			updateStockRow(rowId, "productLaborCost", productLaborCost);

			// 스톤 정보 변환 및 업데이트
			const transformedStoneInfos = transformProductStones(
				productDetail.productStoneDtos,
				policyGrade
			);

			updateStockRow(rowId, "stoneInfos", transformedStoneInfos);

			// 알 가격 및 개수 계산
			const calculatedStoneData = calculateStoneDetails(transformedStoneInfos);

			updateStockRow(
				rowId,
				"mainStonePrice",
				calculatedStoneData.mainStonePrice
			);
			updateStockRow(
				rowId,
				"mainStoneCount",
				calculatedStoneData.mainStoneCount
			);
			updateStockRow(
				rowId,
				"assistanceStonePrice",
				calculatedStoneData.assistanceStonePrice
			);
			updateStockRow(
				rowId,
				"assistanceStoneCount",
				calculatedStoneData.assistanceStoneCount
			);
			updateStockRow(
				rowId,
				"stoneAddLaborCost",
				calculatedStoneData.stoneAddLaborCost
			);
			updateStockRow(
				rowId,
				"stoneWeightTotal",
				calculatedStoneData.stoneWeight
			);
			updateStockRow(
				rowId,
				"stoneWeight",
				calculatedStoneData.stoneWeight.toString()
			);

			// 재질 자동 선택 (판매처 설정 > 카탈로그 기본값)
			let stockMaterialApplied = false;
			const currentStockRow = stockRows.find((r) => r.id === rowId);

			// 먼저 row state에 저장된 store defaults를 확인
			if (
				currentStockRow?.storeAdditionalMaterialId ||
				currentStockRow?.storeAdditionalMaterialName
			) {
				const foundStoreMat = materials.find(
					(m) =>
						m.materialId?.toString() === currentStockRow.storeAdditionalMaterialId ||
						m.materialName === currentStockRow.storeAdditionalMaterialName
				);
				if (foundStoreMat) {
					updateStockRow(rowId, "materialId", foundStoreMat.materialId);
					updateStockRow(rowId, "materialName", foundStoreMat.materialName);
					stockMaterialApplied = true;
				}
			} else if (currentStockRow?.storeId) {
				// row state에 없으면 API로 조회
				try {
					const storeDetailRes = await storeApi.getStore(currentStockRow.storeId);
					if (storeDetailRes?.data?.additionalMaterialId) {
						const storeMatName = storeDetailRes.data.additionalMaterialName;
						const storeMatId = storeDetailRes.data.additionalMaterialId;
						const foundStoreMat = materials.find(
							(m) => m.materialId?.toString() === storeMatId || m.materialName === storeMatName
						);
						if (foundStoreMat) {
							updateStockRow(rowId, "materialId", foundStoreMat.materialId);
							updateStockRow(rowId, "materialName", foundStoreMat.materialName);
							stockMaterialApplied = true;
						}
						// row state에도 저장 (다음 번에는 row state에서 조회하도록)
						updateStockRow(rowId, "storeAdditionalMaterialId", storeMatId || "");
						updateStockRow(rowId, "storeAdditionalMaterialName", storeMatName || "");
					}
				} catch {
					// 무시
				}
			}

			if (!stockMaterialApplied && productDetail.materialDto?.materialName) {
				const foundMaterial = materials.find(
					(m) => m.materialName === productDetail.materialDto?.materialName
				);
				if (foundMaterial) {
					updateStockRow(rowId, "materialId", foundMaterial.materialId);
					updateStockRow(rowId, "materialName", foundMaterial.materialName);
				}
			}

			// 색상 자동 선택 (판매처 설정 > 가격정책 > 카탈로그 기본값)
			let colorApplied = false;
			if (
				currentStockRow?.storeAdditionalColorId ||
				currentStockRow?.storeAdditionalColorName
			) {
				const foundStoreColor = colors.find(
					(c) =>
						c.colorId?.toString() === currentStockRow.storeAdditionalColorId ||
						c.colorName === currentStockRow.storeAdditionalColorName
				);
				if (foundStoreColor) {
					updateStockRow(rowId, "colorId", foundStoreColor.colorId);
					updateStockRow(rowId, "colorName", foundStoreColor.colorName);
					colorApplied = true;
				}
			} else if (currentStockRow?.storeId) {
				// row state에 없으면 API로 조회
				try {
					const storeDetailRes = await storeApi.getStore(currentStockRow.storeId);
					if (storeDetailRes?.data?.additionalColorId) {
						const storeColorName = storeDetailRes.data.additionalColorName;
						const storeColorId = storeDetailRes.data.additionalColorId;
						const foundStoreColor = colors.find(
							(c) => c.colorId?.toString() === storeColorId || c.colorName === storeColorName
						);
						if (foundStoreColor) {
							updateStockRow(rowId, "colorId", foundStoreColor.colorId);
							updateStockRow(rowId, "colorName", foundStoreColor.colorName);
							colorApplied = true;
						}
						// row state에도 저장
						updateStockRow(rowId, "storeAdditionalColorId", storeColorId || "");
						updateStockRow(rowId, "storeAdditionalColorName", storeColorName || "");
					}
				} catch {
					// 무시
				}
			}

			if (!colorApplied && matchingColorName) {
				const foundColor = colors.find(
					(c) => c.colorName === matchingColorName
				);
				if (foundColor) {
					updateStockRow(rowId, "colorId", foundColor.colorId);
					updateStockRow(rowId, "colorName", foundColor.colorName);
					colorApplied = true;
				}
			}

			if (!colorApplied && colors.length > 0) {
				updateStockRow(rowId, "colorId", colors[0].colorId || "1");
				updateStockRow(rowId, "colorName", colors[0].colorName);
			}
		}
	};

	// 행에 포커스가 활성화될 때 과거 주문 데이터와 상품 상세 정보 표시
	const handleRowFocus = async (rowId: string) => {
		const row = stockRows.find((r) => r.id === rowId);
		if (!row) return;

		if (row.productId) {
			if (
				!currentProductDetail ||
				currentProductDetail.productId !== row.productId
			) {
				productApi
					.getProduct(row.productId)
					.then((res) => {
						if (res.success) {
							setCurrentProductDetail(res.data);
						} else {
							setCurrentProductDetail(null);
							handleError(
								new Error(res.message || "상품 정보를 불러오지 못했습니다."),
								"StockCreatePage.getProduct"
							);
						}
					})
					.catch((err) => {
						setCurrentProductDetail(null);
						handleError(err, "StockCreatePage.getProduct");
					});
			}
		} else {
			setCurrentProductDetail(null);
		}

		if (row.storeId && row.productId && row.materialName) {
			const cacheKey = `${row.storeId}-${row.productId}-${row.materialName}`;
			setCurrentDisplayedPastOrders(pastOrdersCache.get(cacheKey) || []);
		} else {
			setCurrentDisplayedPastOrders([]);
		}
	};

	// 검색 컴포넌트 핸들러들
	const openFactorySearch = (rowId: string, initialSearch?: string) => {
		factoryModal.openModal(rowId, initialSearch ? { search: initialSearch } : {});
	};

	// 제조사 선택 적용 함수 (공통 로직)
	// storeHarry 와 동일하게, 공장 선택 시점의 goldHarryLoss 를 factoryHarry 스냅샷으로 row 에 저장.
	// 백엔드 Stock 엔티티에 그대로 전송되어 이후 공장 원본 harry 변경에 영향을 받지 않는다.
	const applyFactorySelection = (rowId: string, factory: FactorySearchDto) => {
		updateStockRow(rowId, "factoryId", factory.factoryId?.toString());
		updateStockRow(rowId, "factoryName", factory.factoryName || "");
		updateStockRow(rowId, "factoryHarry", factory.goldHarryLoss || "");
	};

	const handleFactorySelect = (factory: FactorySearchDto) => {
		if (factoryModal.selectedRowId) {
			applyFactorySelection(factoryModal.selectedRowId, factory);
		}
		factoryModal.handleSelect();
	};

	// 제조사 직접 검색 (Enter 키)
	// 반환값: true = 성공(자동 선택됨), false = 실패(팝업 열림 또는 결과 없음)
	const handleDirectFactorySearch = async (
		rowId: string,
		searchTerm: string
	): Promise<boolean> => {
		try {
			const response = await factoryApi.getFactories(searchTerm, 1, false, 50);
			const factories = response.data?.content || [];

			// 완전 일치 검사 (대소문자 무시)
			const exactMatch = factories.find(
				(factory) =>
					factory.factoryName.toLowerCase() === searchTerm.toLowerCase()
			);

			if (exactMatch) {
				applyFactorySelection(rowId, exactMatch);
				return true; // 성공
			} else {
				// 일치 항목 없거나 결과 없으면 검색어와 함께 팝업 열기
				openFactorySearch(rowId, searchTerm);
				return false;
			}
		} catch (err) {
			handleError(err);
			return false;
		}
	};

	const openProductSearch = (rowId: string, initialSearch?: string) => {
		if (!validateSequence(rowId, "product")) {
			return;
		}
		const row = stockRows.find((r) => r.id === rowId);
		const grade = row?.grade || "1";
		productModal.openModal(rowId, { grade: grade, search: initialSearch || "" });
	};

	// 상품 선택 적용 함수 (공통 로직)
	const applyProductSelection = async (rowId: string, product: ProductDto) => {
		const productIdValue = product.productId;
		const factoryIdValue = product.factoryId;

		// 상품 상세 정보를 먼저 가져오기
		const productDetail = await fetchProductDetail(productIdValue);
		setCurrentProductDetail(productDetail);

		// 기본 상품 정보 업데이트
		updateStockRow(rowId, "productId", productIdValue);
		updateStockRow(rowId, "productName", product.productName || "");
		updateStockRow(
			rowId,
			"productFactoryName",
			product.productFactoryName || ""
		);
		updateStockRow(rowId, "factoryId", factoryIdValue);
		updateStockRow(rowId, "factoryName", product.factoryName || "");
		updateStockRow(rowId, "productLaborCost", product.productLaborCost || 0);
		updateStockRow(
			rowId,
			"productPurchaseCost",
			product.productPurchaseCost || 0
		);

		// classification과 setType 정보 설정
		if (productDetail) {
			updateStockRow(
				rowId,
				"classificationId",
				productDetail.classificationDto?.classificationId || ""
			);
			updateStockRow(
				rowId,
				"classificationName",
				productDetail.classificationDto?.classificationName || ""
			);
			updateStockRow(
				rowId,
				"setTypeId",
				productDetail.setTypeDto?.setTypeId || ""
			);
			updateStockRow(
				rowId,
				"setTypeName",
				productDetail.setTypeDto?.setTypeName || ""
			);

			// stoneInfos 설정 (등급에 맞는 단가 적용)
			const currentRow = stockRows.find((r) => r.id === rowId);
			const storeGrade = currentRow?.grade || "1";
			const policyGrade = `GRADE_${storeGrade}`;

			const transformedStoneInfos = transformProductStones(
				productDetail.productStoneDtos,
				policyGrade
			);

			updateStockRow(rowId, "stoneInfos", transformedStoneInfos);

			// stoneInfos로부터 알 가격과 개수 계산 (등급별 단가 반영)
			const calculatedStoneData = calculateStoneDetails(transformedStoneInfos);

			updateStockRow(
				rowId,
				"mainStonePrice",
				calculatedStoneData.mainStonePrice
			);
			updateStockRow(
				rowId,
				"mainStoneCount",
				calculatedStoneData.mainStoneCount
			);
			updateStockRow(
				rowId,
				"assistanceStonePrice",
				calculatedStoneData.assistanceStonePrice
			);
			updateStockRow(
				rowId,
				"assistanceStoneCount",
				calculatedStoneData.assistanceStoneCount
			);
			updateStockRow(
				rowId,
				"stoneAddLaborCost",
				calculatedStoneData.stoneAddLaborCost
			);
			updateStockRow(
				rowId,
				"stoneWeightTotal",
				calculatedStoneData.stoneWeight
			);
			updateStockRow(rowId, "stoneWeight", calculatedStoneData.stoneWeight.toString());
		} else {
			// productDetail이 없으면 product.productStones로 fallback
			const mainStone = product.productStones.find((stone) => stone.mainStone);
			const mainStonePrice = mainStone
				? (mainStone.laborCost || 0) * (mainStone.stoneQuantity || 0)
				: 0;
			const mainStoneCount = mainStone?.stoneQuantity || 0;

			updateStockRow(rowId, "mainStonePrice", mainStonePrice);
			updateStockRow(rowId, "mainStoneCount", mainStoneCount);

			const assistanceStone = product.productStones.find(
				(stone) => !stone.mainStone
			);
			const assistanceStonePrice = assistanceStone
				? (assistanceStone.laborCost || 0) * (assistanceStone.stoneQuantity || 0)
				: 0;
			const assistanceStoneCount = assistanceStone?.stoneQuantity || 0;

			updateStockRow(rowId, "assistanceStonePrice", assistanceStonePrice);
			updateStockRow(rowId, "assistanceStoneCount", assistanceStoneCount);
		}

		// 재질 자동 선택 (판매처 설정 > 상품 기본값)
		let matSetByStore2 = false;
		const rowForMat2 = stockRows.find((r) => r.id === rowId);
		if (rowForMat2?.storeId) {
			try {
				const sRes2 = await storeApi.getStore(rowForMat2.storeId);
				if (sRes2?.data?.additionalMaterialId) {
					const sMatName2 = sRes2.data.additionalMaterialName;
					const sMatId2 = sRes2.data.additionalMaterialId;
					const foundSMat2 = materials.find(
						(m) => m.materialId?.toString() === sMatId2 || m.materialName === sMatName2
					);
					if (foundSMat2) {
						updateStockRow(rowId, "materialId", foundSMat2.materialId);
						updateStockRow(rowId, "materialName", foundSMat2.materialName);
						matSetByStore2 = true;
					}
				}
			} catch {
				// 무시
			}
		}
		if (!matSetByStore2 && product.productMaterial) {
			const foundMaterial = materials.find(
				(m) => m.materialName === product.productMaterial
			);
			if (foundMaterial) {
				updateStockRow(rowId, "materialId", foundMaterial.materialId);
				updateStockRow(rowId, "materialName", foundMaterial.materialName);
			}
		}

		// productColor 값이 있으면 자동으로 드롭다운에서 선택
		if (product.productColor) {
			const foundColor = colors.find(
				(c) => c.colorName === product.productColor
			);
			if (foundColor) {
				updateStockRow(rowId, "colorId", foundColor.colorId);
				updateStockRow(rowId, "colorName", foundColor.colorName);
			}
		}
	};

	const handleProductSelect = async (product: ProductDto) => {
		if (productModal.selectedRowId) {
			await applyProductSelection(productModal.selectedRowId, product);
		}
		productModal.handleSelect();
	};

	// 상품 직접 검색 (Enter 키)
	// 반환값: true = 성공(자동 선택됨), false = 실패(팝업 열림 또는 결과 없음)
	const handleDirectProductSearch = async (
		rowId: string,
		searchTerm: string
	): Promise<boolean> => {
		// 거래처 선택 여부 확인
		if (!validateSequence(rowId, "product")) {
			return false;
		}

		try {
			const row = stockRows.find((r) => r.id === rowId);
			const grade = row?.grade || "1";
			const response = await productApi.getProducts({
				search: searchTerm,
				grade: grade,
				page: 1,
				size: 50,
			});
			const products = response.data?.content || [];

			// 완전 일치 검사 (모델번호 기준, 대소문자 무시)
			const exactMatch = products.find(
				(product) =>
					product.productName.toLowerCase() === searchTerm.toLowerCase()
			);

			if (exactMatch) {
				await applyProductSelection(rowId, exactMatch);
				return true; // 성공
			} else {
				// 일치 항목 없거나 결과 없으면 검색어와 함께 팝업 열기
				openProductSearch(rowId, searchTerm);
				return false;
			}
		} catch (err) {
			handleError(err);
			return false;
		}
	};

	// 보조석 입고 여부 변경 핸들러
	const handleAssistanceStoneArrivalChange = (id: string, value: string) => {
		if (value === "Y") {
			updateStockRow(id, "assistantStone", true);
			updateStockRow(id, "assistantStoneCreateAt", currentDate);
		} else {
			updateStockRow(id, "assistantStone", false);
			updateStockRow(id, "assistantStoneCreateAt", "");
		}
	};

	const resetOrderRow = (id: string) => {
		if (window.confirm("초기화하시겠습니까?")) {
			// assistantStoneId가 "1"인 보조석 찾기
			const defaultAssistantStone =
				assistantStones.find((a) => a.assistantStoneId.toString() === "1") ||
				assistantStones[0] ||
				null;

			setStockRows((prevRows) =>
				prevRows.map((row) => {
					if (row.id === id) {
						return {
							...row,
							createAt: globalOrderDate || currentDate,
							storeId: defaultStore?.storeId || "1",
							storeName: defaultStore?.storeName || "",
							grade: defaultStore?.grade || "1",
							productId: "",
							productName: "",
							materialId: "",
							materialName: "",
							colorId: "1",
							colorName: "",
							factoryId: "",
							factoryName: "",
							factoryHarry: "",
							productSize: "",
							productPurchaseCost: 0,
							goldWeight: "",
							stoneWeight: "0",
							isProductWeightSale: false,
							mainStoneNote: "",
							assistanceStoneNote: "",
							orderNote: "",
							stoneInfos: [],
							productLaborCost: 0,
							productAddLaborCost: 0,
							mainStonePrice: 0,
							assistanceStonePrice: 0,
							mainStoneCount: 0,
							assistanceStoneCount: 0,
							additionalStonePrice: 0,
							stoneWeightTotal: 0,
							assistantStone: false,
							assistantStoneId:
								defaultAssistantStone?.assistantStoneId.toString() || "1",
							assistantStoneName:
								defaultAssistantStone?.assistantStoneName || "",
							assistantStoneCreateAt: "",
							totalWeight: 0,
							storeHarry: defaultStore?.goldHarryLoss || "",
							classificationId: "",
							classificationName: "",
							setTypeId: "",
							setTypeName: "",
						};
					}
					return row;
				})
			);
		}
	};

	// 초기 데이터 로드
	useEffect(() => {
		const loadInitialData = async () => {
			try {
				setLoading(true);

				const productId = searchParams.get("productId");
				const productName = searchParams.get("productName");

				const [materialRes, colorRes, assistantStoneRes, goldHarryRes, storeRes] =
					await Promise.all([
						materialApi.getMaterials(),
						colorApi.getColors(),
						assistantStoneApi.getAssistantStones(),
						goldHarryApi.getGoldHarry(),
						storeApi.getStore("1"), // 본인 거래처 (id: 1) 자동 로드
					]);

				// 본인 거래처 정보 설정
				let defaultStoreData = {
					storeId: "1",
					storeName: "",
					grade: "1",
					storeHarry: "",
				};
				if (storeRes.success && storeRes.data) {
					defaultStoreData = {
						storeId: storeRes.data.accountId?.toString() || "1",
						storeName: storeRes.data.accountName || "",
						grade: storeRes.data.grade || "1",
						storeHarry: storeRes.data.goldHarryLoss || "",
					};
					setDefaultStore({
						storeId: defaultStoreData.storeId,
						storeName: defaultStoreData.storeName,
						grade: defaultStoreData.grade,
						goldHarryLoss: defaultStoreData.storeHarry,
					});
				}

				if (materialRes.success) {
					const loadedMaterials = (materialRes.data || []).map((m) => ({
						materialId: m.materialId?.toString() || "",
						materialName: m.materialName,
						materialGoldPurityPercent: m.materialGoldPurityPercent || "",
					}));
					setMaterials(loadedMaterials);
				}
				if (colorRes.success) {
					const loadedColors = (colorRes.data || []).map((c) => ({
						colorId: c.colorId || "",
						colorName: c.colorName,
						colorNote: c.colorNote || "",
					}));
					setColors(loadedColors);
				}
				const loadedAssistantStones: AssistantStoneDto[] = assistantStoneRes.success
					? (assistantStoneRes.data || []).map((a) => ({
							assistantStoneId: a.assistantStoneId,
							assistantStoneName: a.assistantStoneName,
						}))
					: [];
				setAssistantStones(loadedAssistantStones);
				if (goldHarryRes.success) {
					const loadedGoldHarries = (goldHarryRes.data || []).map((g) => ({
						goldHarryId: g.goldHarryId?.toString() || "",
						goldHarry: g.goldHarry,
					}));
					setGoldHarries(loadedGoldHarries);
				}

				// assistantStoneId가 "1"인 보조석 찾기 (loadedAssistantStones 사용 - state는 아직 반영 안됨)
				const defaultAssistantStone =
					loadedAssistantStones.find((a) => a.assistantStoneId.toString() === "1") ||
					loadedAssistantStones[0] ||
					null;

				// 초기 5개 행 생성
				const initialRowCount = 5;
				const initialRows: StockOrderRows[] = [];

				for (let i = 0; i < initialRowCount; i++) {
					const newRow: StockOrderRows = {
						id: `${Date.now()}-${i}`,
						createAt: globalOrderDate || currentDate,
						shippingAt: currentDate,
						storeId: defaultStoreData.storeId,
						storeName: defaultStoreData.storeName,
						grade: defaultStoreData.grade,
						productId: i === 0 && productId ? productId : "",
						productName:
							i === 0 && productName ? decodeURIComponent(productName) : "",
						productFactoryName: "",
						materialId: "",
						materialName: "",
						colorId: "",
						colorName: "",
						factoryId: "",
						factoryName: "",
						productSize: "",
						productPurchaseCost: 0,
						goldWeight: "",
						stoneWeight: "",
						isProductWeightSale: false,
						mainStoneNote: "",
						assistanceStoneNote: "",
						orderNote: "",
						stoneInfos: [],
						productLaborCost: 0,
						productAddLaborCost: 0,
						mainStonePrice: 0,
						assistanceStonePrice: 0,
						mainStoneCount: 0,
						assistanceStoneCount: 0,
						stoneAddLaborCost: 0,
						stoneWeightTotal: 0,
						assistantStoneId:
							defaultAssistantStone?.assistantStoneId.toString() || "1",
						assistantStone: false,
						assistantStoneName: defaultAssistantStone?.assistantStoneName || "",
						assistantStoneCreateAt: "",
						totalWeight: 0,
						storeHarry: defaultStoreData.storeHarry,
						factoryHarry: "",
						classificationId: "",
						classificationName: "",
						setTypeId: "",
						setTypeName: "",
					};

					initialRows.push(newRow);
				}
				setStockRows(initialRows);
			} catch (err) {
				handleError(err);
			} finally {
				setLoading(false);
			}
		};

		loadInitialData();
	}, []);

	// 재고 제출
	const handleSubmit = async () => {
		const validRows = stockRows.filter(
			(row) => row.storeId && row.productId && row.materialId
		);

		// 필터링된 행 정보 출력
		const filteredOutRows = stockRows.filter(
			(row) => !row.storeId || !row.productId || !row.materialId || !row.colorId
		);

		if (validRows.length === 0) {
			showToast(
				"주문할 상품을 추가해주세요. (거래처, 모델번호, 재질, 색상은 필수입니다)",
				"error",
				4000
			);
			return;
		}

		if (filteredOutRows.length > 0) {
			const confirmMsg = `${validRows.length}개의 재고가 저장됩니다.`;
			if (!confirm(confirmMsg)) {
				return;
			}
		}

		try {
			setLoading(true);

			const promises = validRows.map((row) => {
				let assistantStoneName = row.assistantStoneName;
				if (!assistantStoneName && row.assistantStoneId) {
					const foundStone = assistantStones.find(
						(s) => s.assistantStoneId.toString() === row.assistantStoneId
					);
					assistantStoneName = foundStone?.assistantStoneName || "";
				}

				const stockData: StockCreateRequest = {
					storeId: row.storeId,
					storeName: row.storeName,
					storeGrade: row.grade,
					storeHarry: row.storeHarry,
					factoryId: row.factoryId,
					factoryName: row.factoryName,
					factoryHarry: row.factoryHarry,
					productId: row.productId,
					productName: row.productName,
					productFactoryName: row.productFactoryName,
					productSize: row.productSize,
					stockNote: row.orderNote,
					isProductWeightSale: row.isProductWeightSale,
					productPurchaseCost: row.productPurchaseCost,
					productLaborCost: row.productLaborCost || 0,
					productAddLaborCost: row.productAddLaborCost as number,
					materialId: row.materialId,
					materialName: row.materialName,
					colorId: row.colorId,
					colorName: row.colorName,
					classificationId: row.classificationId,
					classificationName: row.classificationName,
					setTypeId: row.setTypeId,
					setTypeName: row.setTypeName,
					goldWeight: parseFloat(row.goldWeight) || 0,
					stoneWeight: parseFloat(row.stoneWeight) || 0,
					mainStoneNote: row.mainStoneNote,
					assistanceStoneNote: row.assistanceStoneNote,
					assistantStone: row.assistantStone,
					assistantStoneId: row.assistantStoneId,
					assistantStoneName: assistantStoneName,
					assistantStoneCreateAt: row.assistantStoneCreateAt,
					stoneInfos: row.stoneInfos,
					stoneAddLaborCost: row.stoneAddLaborCost || 0,
				};

				return stockApi.createStock(stockData, orderStatus);
			});

			await handleApiSubmit({
				promises,
				successMessage: `${validRows.length}개의 재고가 성공적으로 등록되었습니다.`,
				failureMessage:
					"일부 재고 등록에 실패했습니다.\n실패한 항목을 확인해주세요.",
				parentMessageType: "STOCK_CREATED",
				parentMessageData: { count: validRows.length },
				logMessage: "재고 등록",
			});
		} catch (err) {
			handleError(err);
		} finally {
			setLoading(false);
		}
	};

	// 취소
	const handleCancel = () => {
		if (window.confirm("작성을 취소하시겠습니까?")) {
			if (window.opener) {
				window.close();
			}
		}
	};

	if (loading && stockRows.length === 0) {
		return (
			<div className="loading-container">
				<div className="spinner"></div>
				<p>데이터 불러오는 중...</p>
			</div>
		);
	}

	return (
		<div className="stock-create-page">
			{/* 상품 정보 섹션 */}
			<ProductInfoSection
				currentProductDetail={currentProductDetail}
				title="선택된 상품 정보"
			/>

			{/* 과거 거래내역 섹션 */}
			<PastOrderHistory
				pastOrders={currentDisplayedPastOrders}
				title="과거 거래내역"
				maxRows={4}
			/>

			{/* 재고 주문 테이블 (전역 주문일 선택기는 테이블 컨테이너 내부 상단에 통합) */}
			<StockTable
				mode="create"
				stockRows={stockRows}
				loading={loading}
				materials={materials}
				colors={colors}
				assistantStones={assistantStones}
				goldHarries={goldHarries}
				onRowDelete={resetOrderRow}
				onRowUpdate={updateStockRow}
				onRowFocus={handleRowFocus}
				onRequiredFieldClick={handleRequiredFieldClick}
				onProductSearchOpen={openProductSearch}
				onFactorySearchOpen={openFactorySearch}
				onDirectProductSearch={handleDirectProductSearch}
				onDirectFactorySearch={handleDirectFactorySearch}
				onAssistanceStoneArrivalChange={handleAssistanceStoneArrivalChange}
				onAddStockRow={() => {}}
				onStoneInfoOpen={openStoneInfoManager}
				validateSequence={validateSequence}
				isRowInputEnabled={isRowInputEnabled}
				tableHeader={
					<div className="global-order-date-bar">
						<label className="global-order-date-label">
							전체 주문일
							<input
								type="date"
								value={globalOrderDate}
								onChange={(e) =>
									handleGlobalOrderDateChange(e.target.value)
								}
								disabled={loading}
								className="global-order-date-input"
							/>
						</label>
					</div>
				}
			/>

			{/* 하단 버튼 */}
			<div className="form-actions">
				<button
					className="btn-cancel"
					onClick={handleCancel}
					disabled={loading}
				>
					취소
				</button>
				<button
					className="btn-submit"
					onClick={handleSubmit}
					disabled={loading}
				>
					{loading ? "처리 중..." : "등록"}
				</button>
			</div>

			{/* 검색 컴포넌트들 - 팝업 방식 */}
			{factoryModal.isOpen && (
				<FactorySearch
					onSelectFactory={handleFactorySelect}
					onClose={factoryModal.closeModal}
					initialSearch={factoryModal.additionalParams.search || ""}
				/>
			)}

			{productModal.isOpen && (
				<ProductSearch
					onSelectProduct={handleProductSelect}
					onClose={productModal.closeModal}
					grade={productModal.additionalParams.grade || "1"}
					initialSearch={productModal.additionalParams.search || ""}
				/>
			)}
		</div>
	);
};

export default StockCreatePage;
