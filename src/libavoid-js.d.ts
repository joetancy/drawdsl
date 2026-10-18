// The package's export map points to a missing declaration file.
// Describe the bindings used by DrawDSL until the package supplies that file.
declare module "libavoid-js" {
    interface WasmObject { delete(): void }
    interface WasmPoint extends WasmObject { x: number; y: number }
    interface Polyline extends WasmObject { size(): number; at(index: number): WasmPoint }
    interface Connector { displayRoute(): Polyline }
    interface Pin { setExclusive(exclusive: boolean): void }
    interface Router extends WasmObject {
        setRoutingParameter(parameter: number, value: number): void;
        setRoutingOption(option: number, value: boolean): void;
        processTransaction(): void;
    }
    interface Shape { id(): number }
    interface Bindings {
        RouterFlag: { OrthogonalRouting: { value: number } };
        RoutingParameter: { shapeBufferDistance: number; idealNudgingDistance: number };
        RoutingOption: {
            nudgeOrthogonalSegmentsConnectedToShapes: number;
            nudgeOrthogonalTouchingColinearSegments: number;
            nudgeSharedPathsWithCommonEndPoint: number;
            performUnifyingNudgingPreprocessingStep: number;
        };
        Router: new (flags: number) => Router;
        Point: new (x: number, y: number) => WasmPoint;
        Rectangle: new (topLeft: WasmPoint, bottomRight: WasmPoint) => WasmObject;
        ShapeRef: new (router: Router, rectangle: WasmObject) => Shape;
        ShapeConnectionPin: new (shape: Shape, classId: number, x: number, y: number, proportional: boolean, insideOffset: number, directions: number) => Pin;
        ConnEnd: new (shape: Shape, classId: number) => WasmObject;
        ConnRef: new (router: Router, source: WasmObject, target: WasmObject) => Connector;
    }
    export const AvoidLib: {
        load(wasmPath?: string): Promise<void>;
        getInstance(): Bindings;
    };
}
