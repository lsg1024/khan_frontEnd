import React, { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { stockApi } from "../../../libs/api/stockApi";
import { materialApi } from "../../../libs/api/materialApi";
import { colorApi } from "../../../libs/api/colorApi";
import { assistantStoneApi } from "../../../libs/api/assistantStoneApi";
import { goldHarryApi } from "../../../libs/api/goldHarryApi";
import { storeApi } from "../../../libs/api/storeApi";
import { useErrorHandler } from "../../utils/errorHandler";
import { getLocalDate } from "../../utils/dateUtils";
import type { MaterialDto } from "../../types/materialDto";
import type { ColorDto } from "../../types/colorDto";
import type { AssistantStoneDto } from "../../types/AssistantStoneDto";
import type { goldHarryResponse as GoldHarryDto } from "../../types/goldHarryDto";
import type {
	StockOrderRows,
	StockRegisterRequest,
	ResponseDetail,
} from "../../types/stockDto";
import StoreSearch from "../../components/common/store/StoreSearch";
import FactorySearch from "../../components/common/factory/FactorySearch";
import ProductSearch from "../../components/common/product/ProductSearch";
import type { FactorySearchDto } from "../../types/factoryDto";
import type { StoreSearchDto, AccountInfoDto } from "../../types/storeDto";
import type { ProductDto } from "../../types/productDto";
import StockTable from "../../components/common/stock/StockTable";
import { calculateStoneDetails } from "../../utils/calculateStone";
import { syncStockWeightFields } from "../../utils/stockWeightSync";

const POPUP_ORIGIN = window.location.origin;

const convertToStockOrderRowData = (
	response: ResponseDetail,
	grade: string,
	materials: MaterialDto[],
	colors: ColorDto[],
	assistantStones: AssistantStoneDto[]
): StockOrderRows => {
	const calculatedStoneData = calculateStoneDetails(response.stoneInfos);

	const foundMaterial = materials.find(
		(m) => m.materialName === response.materialName
	);
	const foundColor = colors.find((c) => c.colorName === response.colorName);
	const foundAssistantStone = assistantStones.find(
		(a) => a.assistantStoneName === response.assistantStoneName
	);

	const goldWeightNum = Number(response.goldWeight);
	const stoneWeightNum = Number(response.stoneWeight);
	const totalWeightNum =
		Math.round(
			((Number.isFinite(goldWeightNum) ? goldWeightNum : 0) +
				(Number.isFinite(stoneWeightNum) ? stoneWeightNum : 0)) *
				1000
		) / 1000;

	const stockRow: StockOrderRows = {
		createAt: response.createAt,
		shippingAt: "",
		id: response.flowCode,
		storeId: response.storeId,
		storeName: response.storeName,
		grade: grade,
		productId: response.productId,
		productName: response.productName,
		productFactoryName: "",
		productPurchaseCost: response.productPurchaseCost || 0,
		materialId: foundMaterial?.materialId || "",
		materialName: response.materialName,
		colorId: foundColor?.colorId || "",
		colorName: response.colorName,
		factoryId: response.factoryId,
		factoryName: response.factoryName,
		productSize: response.productSize,
		goldWeight: response.goldWeight,
		stoneWeight: response.stoneWeight,
		isProductWeightSale: false,
		mainStoneNote: response.mainStoneNote,
		assistanceStoneNote: response.assistanceStoneNote,
		orderNote: response.note,
		stoneInfos: response.stoneInfos || [],
		productLaborCost: response.productLaborCost || 0,
		productAddLaborCost: response.productAddLaborCost || 0,
		mainStonePrice: calculatedStoneData.mainStonePrice,
		assistanceStonePrice: calculatedStoneData.assistanceStonePrice,
		mainStoneCount: calculatedStoneData.mainStoneCount,
		assistanceStoneCount: calculatedStoneData.assistanceStoneCount,
		
		stoneAddLaborCost: response.stoneAddLaborCost || 0,
		stoneWeightTotal: calculatedStoneData.stoneWeight, // 계산된 알중량 합계
		// 보조석 관련 필드
		assistantStone: response.assistantStone || false,
		assistantStoneId: foundAssistantStone?.assistantStoneId.toString() || "",
		assistantStoneName: response.assistantStoneName || "",
		assistantStoneCreateAt: response.assistantStoneCreateAt || "",
		totalWeight: totalWeightNum,
		storeHarry: response.storeHarry,
		classificationId: "",
		classificationName: "",
		setTypeId: "",
		setTypeName: "",
	};

	return stockRow;
};

const StockRegisterPage: React.FC = () => {
	const [searchParams] = useSearchParams();
	const { handleError } = useErrorHandler();

	// 1. 상태: 단일 객체/값에서 배열 또는 Map 형태로 변경
	const [stockRows, setOrderRows] = useState<StockOrderRows[]>([]);
	const [loading, setLoading] = useState(true);

	// 드롭다운 데이터 (한 번만 로드하면 됨)
	const [materials, setMaterials] = useState<
		MaterialDto[]
	>([]);
	const [colors, setColors] = useState<
		ColorDto[]
	>([]);
	const [assistantStones, setAssistantStones] = useState<
		AssistantStoneDto[]
	>([]);
	const [goldHarries, setGoldHarries] = useState<
		GoldHarryDto[]
	>([]);

	const [isStoreSearchOpen, setIsStoreSearchOpen] = useState(false);
	const [selectedRowForStore, setSelectedRowForStore] = useState<string>("");
	const [isFactoryModalOpen, setIsFactoryModalOpen] = useState(false);
	const [selectedRowForFactory, setSelectedRowForFactory] =
		useState<string>("");
	const [isProductSearchOpen, setIsProductSearchOpen] = useState(false);
	const [selectedRowForProduct, setSelectedRowForProduct] =
		useState<string>("");

	const currentDate = getLocalDate();

	// 검색 컴포넌트 핸들러들
	const openStoreSearch = (rowId: string) => {
		setSelectedRowForStore(rowId);
		setIsStoreSearchOpen(true);
	};

	const openProductSearch = (rowId: string) => {
		setSelectedRowForProduct(rowId);
		setIsProductSearchOpen(true);
	};

	const openFactorySearch = (rowId: string) => {
		setSelectedRowForFactory(rowId);
		setIsFactoryModalOpen(true);
	};

	// 검색 결과 선택 핸들러들
	const handleStoreSelect = async (store: StoreSearchDto | AccountInfoDto) => {
		if (selectedRowForStore) {
			if (store.accountId === undefined || store.accountId === null) {
				alert("거래처 ID가 누락되었습니다. 다른 거래처를 선택해주세요.");
				return;
			}

			onRowUpdate(selectedRowForStore, "storeId", store.accountId.toString());
			onRowUpdate(selectedRowForStore, "storeName", store.accountName || "");

			try {
				const gradeResponse = await storeApi.getStoreGrade(
					store.accountId.toString()
				);
				if (gradeResponse.success && gradeResponse.data) {
					onRowUpdate(selectedRowForStore, "grade", gradeResponse.data);
				}
			} catch (err) {
				handleError(err);
				onRowUpdate(selectedRowForStore, "grade", ""); // 실패 시 등급 초기화
			}
		}
		setIsStoreSearchOpen(false);
		setSelectedRowForStore("");
	};

	// 거래처 검색 팝업 닫기 핸들러
	const handleStoreSearchClose = useCallback(() => {
		setIsStoreSearchOpen(false);
		setSelectedRowForStore("");
	}, []);

	const handleProductSelect = (product: ProductDto) => {
		if (selectedRowForProduct) {
			if (!product.productId) {
				alert("상품 ID가 누락되었습니다. 다른 상품을 선택해주세요.");
				return;
			}

			if (!product.factoryId) {
				alert("제조사 ID가 누락되었습니다. 다른 상품을 선택해주세요.");
				return;
			}

			const productIdValue = product.productId;
			const factoryIdValue = product.factoryId;
			onRowUpdate(selectedRowForProduct, "productId", productIdValue);
			onRowUpdate(
				selectedRowForProduct,
				"productName",
				product.productName || ""
			);
			onRowUpdate(
				selectedRowForProduct,
				"productFactoryName",
				product.productFactoryName || ""
			);
			onRowUpdate(selectedRowForProduct, "factoryId", factoryIdValue);
			onRowUpdate(
				selectedRowForProduct,
				"factoryName",
				product.factoryName || ""
			);

			onRowUpdate(
				selectedRowForProduct,
				"productPurchaseCost",
				product.productPurchaseCost || 0
			);
			onRowUpdate(
				selectedRowForProduct,
				"productLaborCost",
				product.productLaborCost || 0
			);

			// productMaterial 값이 있으면 자동으로 드롭다운에서 선택
			if (product.productMaterial) {
				const foundMaterial = materials.find(
					(m) => m.materialName === product.productMaterial
				);
				if (foundMaterial) {
					onRowUpdate(
						selectedRowForProduct,
						"materialId",
						foundMaterial.materialId
					);
					onRowUpdate(
						selectedRowForProduct,
						"materialName",
						foundMaterial.materialName
					);
				}
			}

			// productColor 값이 있으면 자동으로 드롭다운에서 선택
			if (product.productColor) {
				const foundColor = colors.find(
					(c) => c.colorName === product.productColor
				);
				if (foundColor) {
					onRowUpdate(selectedRowForProduct, "colorId", foundColor.colorId);
					onRowUpdate(selectedRowForProduct, "colorName", foundColor.colorName);
				}
			}
		}
		setIsProductSearchOpen(false);
		setSelectedRowForProduct("");
	};

	// 상품 검색 팝업 닫기 핸들러
	const handleProductSearchClose = useCallback(() => {
		setIsProductSearchOpen(false);
		setSelectedRowForProduct("");
	}, []);

	const handleFactorySelect = (factory: FactorySearchDto) => {
		if (selectedRowForFactory) {
			if (factory.factoryId === undefined || factory.factoryId === null) {
				alert("제조사 ID가 누락되었습니다. 다른 제조사를 선택해주세요.");
				return;
			}

			const factoryIdValue = factory.factoryId.toString();
			onRowUpdate(selectedRowForFactory, "factoryId", factoryIdValue);
			onRowUpdate(
				selectedRowForFactory,
				"factoryName",
				factory.factoryName || ""
			);
		}
		setIsFactoryModalOpen(false);
		setSelectedRowForFactory("");
	};

	// 제조사 검색 팝업 닫기 핸들러
	const handleFactorySearchClose = useCallback(() => {
		setIsFactoryModalOpen(false);
		setSelectedRowForFactory("");
	}, []);

	// 스톤 정보 관리 팝업 열기
	const openStoneInfoManager = (rowId: string) => {
		const row = stockRows.find((r) => r.id === rowId);
		const factoryIdParam = row?.factoryId ? `&factoryId=${row.factoryId}` : "";
		const url = `/orders/stone-info?rowId=${rowId}&origin=${POPUP_ORIGIN}${factoryIdParam}`;
		const NAME = `stoneInfo_${rowId}`;
		const FEATURES = "resizable=yes,scrollbars=yes,width=1200,height=400";
		const popup = window.open(url, NAME, FEATURES);
		if (popup) {
			const handleMessage = (event: MessageEvent) => {
				if (
					event.data.type === "REQUEST_STONE_INFO" &&
					event.data.rowId === rowId
				) {
					const row = stockRows.find((r) => r.id === rowId);
					popup.postMessage(
						{
							type: "STONE_INFO_DATA",
							stoneInfos: row?.stoneInfos || [],
						},
						window.location.origin
					);
				} else if (
					event.data.type === "STONE_INFO_SAVE" &&
					event.data.rowId === rowId
				) {
					// 스톤 정보 업데이트
					onRowUpdate(rowId, "stoneInfos", event.data.stoneInfos);

					// 스톤 정보 변경 시 알 단가 자동 계산
					const calculatedStoneData = calculateStoneDetails(
						event.data.stoneInfos
					);
					onRowUpdate(
						rowId,
						"mainStonePrice",
						calculatedStoneData.mainStonePrice
					);
					onRowUpdate(
						rowId,
						"assistanceStonePrice",
						calculatedStoneData.assistanceStonePrice
					);
					onRowUpdate(
						rowId,
						"stoneAddLaborCost",
						calculatedStoneData.stoneAddLaborCost
					);
					onRowUpdate(
						rowId,
						"mainStoneCount",
						calculatedStoneData.mainStoneCount
					);
					onRowUpdate(
						rowId,
						"assistanceStoneCount",
						calculatedStoneData.assistanceStoneCount
					);

					// stoneWeightTotal 업데이트 (UI 표시용)
					onRowUpdate(
						rowId,
						"stoneWeightTotal",
						calculatedStoneData.stoneWeight
					);

					// stoneWeight와 goldWeight 자동 계산
					const row = stockRows.find((r) => r.id === rowId);
					if (row) {
						const totalWeight = Number(row.totalWeight || 0);
						const newStoneWeightTotal = calculatedStoneData.stoneWeight;

						// goldWeight = 총중량 - 알중량
						const calculatedGoldWeight = totalWeight - newStoneWeightTotal;

						// goldWeight 업데이트 (총중량 - 알중량)
						onRowUpdate(rowId, "goldWeight", calculatedGoldWeight.toFixed(3));
						// stoneWeight 업데이트 (알중량 기준)
						onRowUpdate(rowId, "stoneWeight", newStoneWeightTotal.toFixed(3));
					}
				}
			};
			window.addEventListener("message", handleMessage);

			// 팝업이 닫힐 때 이벤트 리스너 제거
			const checkClosed = setInterval(() => {
				if (popup.closed) {
					window.removeEventListener("message", handleMessage);
					clearInterval(checkClosed);
				}
			}, 1000);
		}
	};

	useEffect(() => {
		const idsParam = searchParams.get("ids");
		if (!idsParam) {
			handleError(new Error("재고등록할 주문 ID가 전달되지 않았습니다."), "StockRegister");
			setLoading(false);
			return;
		}
		const ids = idsParam.split(",");

		const loadAllData = async () => {
			try {
				const [
					materialRes,
					colorRes,
					assistantStoneRes,
					goldHarryRes,
					stockOrdersRes,
				] = await Promise.all([
					materialApi.getMaterials(),
					colorApi.getColors(),
					assistantStoneApi.getAssistantStones(),
					goldHarryApi.getGoldHarry(),
					stockApi.getStockDetail(ids),
				]);

				const loadedMaterials = materialRes.success
					? (materialRes.data || []).map((m) => ({
							materialId: m.materialId?.toString() || "",
							materialName: m.materialName,
					  }))
					: [];
				const loadedColors = colorRes.success
					? (colorRes.data || []).map((c) => ({
							colorId: c.colorId?.toString() || "",
							colorName: c.colorName,
					  }))
					: [];
				const loadedAssistantStones = assistantStoneRes.success
					? (assistantStoneRes.data || []).map((a) => ({
							assistantStoneId: a.assistantStoneId,
							assistantStoneName: a.assistantStoneName,
					  }))
					: [];
				const loadedGoldHarries = goldHarryRes.success
					? (goldHarryRes.data || []).map((h) => ({
							goldHarryId: h.goldHarryId?.toString() || "",
							goldHarry: h.goldHarry, // goldHarryName이 아니라 goldHarry
					  }))
					: [];

				setMaterials(loadedMaterials);
				setColors(loadedColors);
				setAssistantStones(loadedAssistantStones);
				setGoldHarries(loadedGoldHarries);
				if (stockOrdersRes.success && stockOrdersRes.data) {
					const stockResponses = stockOrdersRes.data;

					const gradePromises = stockResponses.map((res) =>
						storeApi.getStoreGrade(res.storeId)
					);
					const gradeResults = await Promise.all(gradePromises);
					const grades = gradeResults.map((res) => res.data);

					const allRows = stockResponses.map((response, index) =>
						convertToStockOrderRowData(
							response,
							grades[index] ?? "1",
							loadedMaterials,
							loadedColors,
							loadedAssistantStones
						)
					);

					console.log("변환된 stockRows:", allRows);
					console.log("첫 번째 row의 storeHarry:", allRows[0]?.storeHarry);

					setOrderRows(allRows);
				}
			} catch (err) {
				handleError(err);
			} finally {
				setLoading(false);
			}
		};

		loadAllData();
	}, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

	const onRowUpdate = (
		id: string,
		field: keyof StockOrderRows,
		value: unknown
	) => {
		// 무게 항등식(총중량 = 금중량 + 알중량) 자동 유지.
		// 기존에는 단순 spread 만 수행하여 사용자가 총중량을 수정해도 row.goldWeight 가
		// 갱신되지 않고 초기 response 값(보통 0) 으로 저장되는 버그가 있었음.
		// StockCreatePage / StockUpdatePage 와 동일하게 syncStockWeightFields 를 적용.
		setOrderRows((prevRows) =>
			prevRows.map((row) =>
				row.id === id
					? { ...row, ...syncStockWeightFields(row, field, value) }
					: row
			)
		);
	};

	const handleSave = async () => {
		if (stockRows.length === 0) {
			alert("저장할 정보가 없습니다.");
			return;
		}

		if (
			!window.confirm(
				`총 ${stockRows.length}개의 주문을 일괄 재고 등록하시겠습니까?`
			)
		) {
			return;
		}

		setLoading(true);
		try {
			const savePromises = stockRows.map((row) => {
				const stockDto: StockRegisterRequest = {
					createAt: row.createAt,
					flowCode: row.id,
					materialId: row.materialId,
					materialName: row.materialName,
					colorId: row.colorId,
					colorName: row.colorName,
					productSize: row.productSize,
					isProductWeightSale: row.isProductWeightSale,
					productPurchaseCost: row.productPurchaseCost || 0,
					productLaborCost: row.productLaborCost || 0,
					productAddLaborCost: row.productAddLaborCost || 0,
					storeHarry: row.storeHarry,
					goldWeight: row.goldWeight || "0",
					stoneWeight: row.stoneWeight || "0",
					orderNote: row.orderNote || "",
					mainStoneNote: row.mainStoneNote || "",
					assistanceStoneNote: row.assistanceStoneNote || "",
					assistantStoneId: row.assistantStoneId || "1",
					assistantStone: row.assistantStone || false,
					assistantStoneName: row.assistantStoneName || "",
					assistantStoneCreateAt: row.assistantStoneCreateAt || "",
					stoneInfos: row.stoneInfos || [],
					stoneAddLaborCost: row.stoneAddLaborCost || 0,
				};

				return stockApi.updateStockRegister(row.id, "STOCK", stockDto);
			});

			await Promise.all(savePromises);

			alert(
				`총 ${stockRows.length}개의 주문이 성공적으로 재고 등록되었습니다.`
			);

			// 부모 창으로 메시지 전송 (새로고침용)
			if (window.opener) {
				window.opener.postMessage(
					{ type: "STOCK_REGISTERED" },
					window.location.origin
				);
			}

			window.close();
		} catch (err) {
			handleError(err);
		} finally {
			setLoading(false);
		}
	};

	if (loading) {
		return (
			<div className="loading-container">
				<div className="spinner"></div>
				<p>주문 정보를 불러오는 중...</p>
			</div>
		);
	}

	const handleAssistanceStoneArrivalChange = (id: string, value: string) => {
		if (value === "Y") {
			// Y로 변경 시 현재 날짜를 자동 설정
			onRowUpdate(id, "assistantStone", true);
			onRowUpdate(id, "assistantStoneCreateAt", currentDate);
		} else {
			// N으로 변경 시 날짜 초기화
			onRowUpdate(id, "assistantStone", false);
			onRowUpdate(id, "assistantStoneCreateAt", "");
		}
	};

	return (
		<div className="order-update-page">
			<div className="page-header">
				<h3>일괄 재고 등록</h3>
				<p>총 {stockRows.length}개의 주문을 등록합니다.</p>
			</div>
			<div className="bulk-order-item">
				<StockTable
					mode="update"
					stockRows={stockRows}
					loading={loading}
					materials={materials}
					colors={colors}
					assistantStones={assistantStones}
					goldHarries={goldHarries}
					onRowUpdate={onRowUpdate}
					onAssistanceStoneArrivalChange={handleAssistanceStoneArrivalChange}
					onStoneInfoOpen={openStoneInfoManager}
					onStoreSearchOpen={openStoreSearch}
					onProductSearchOpen={openProductSearch}
					onFactorySearchOpen={openFactorySearch}
				/>
			</div>
			{/* 저장/취소 버튼 */}
			<div className="detail-button-group">
				<button
					className="btn-cancel"
					onClick={() => window.close()}
					disabled={loading}
				>
					취소
				</button>
				<button className="btn-submit" onClick={handleSave} disabled={loading}>
					{loading ? "저장 중..." : `전체 ${stockRows.length}개 재고 등록`}
				</button>
			</div>
			{/* 검색 컴포넌트들 - 팝업 방식 */}
			{isStoreSearchOpen && (
				<StoreSearch
					onSelectStore={handleStoreSelect}
					onClose={handleStoreSearchClose}
				/>
			)}
			{isFactoryModalOpen && (
				<FactorySearch
					onSelectFactory={handleFactorySelect}
					onClose={handleFactorySearchClose}
				/>
			)}
			{isProductSearchOpen && (
				<ProductSearch
					onSelectProduct={handleProductSelect}
					onClose={handleProductSearchClose}
					grade={
						stockRows.find((r) => r.id === selectedRowForProduct)?.grade || "1"
					}
				/>
			)}
		</div>
	);
};

export default StockRegisterPage;
