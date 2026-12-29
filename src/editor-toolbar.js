import React, { forwardRef, useCallback, useEffect, useImperativeHandle, Fragment, useState, useRef } from "react";
import { View, StyleSheet, TouchableOpacity, Text, Pressable, ScrollView } from "react-native";
import Svg, { Line } from "react-native-svg";
import { AppText, availableColorPicker, colors, dimensions, getEraserIcon, getIconButton, IconButton, semanticColors, Spacer, textSizes } from "./elements";
import FadeInView from "./FadeInView";
import { getRowDirections, translate, useKeyboardLanguage } from "./lang";
import { trace } from "./log";
import { BrushSizePicker, MyColorPicker, TextSizePicker } from "./pickers";
import { getSvgIcon, MarkerStroke } from "./svg-icons";
import { FEATURES, getFeaturesSetting, isFeatureReleased, getSetting, KB_SPEAK_DICTATE, SPEAK_DICTATE_MODE } from "./settings";
import { IIF } from "./canvas/utils";
import { MyIcon } from "./common/icons";

export const TextAlignment = {
    RIGHT: "Right",
    LEFT: "Left",
    CENTER: "Center",
}
const Pickers = {
    NONE: 0,
    IMAGE: 1,
    TEXT: 2,
    BRUSH: 3,
    MARKER: 5,
    TABLE: 6,
    ZOOM: 7,
    COLOR: 8,
    VOICE: 9,
    RULER: 10,
    AUDIO: 11,
    SPEAK_DICTATE: 12,
    CUT: 13,
    FILL: 14,
}

// menus that open by themselves with their tool: leaving them does not open the next tool's menu
const AUTO_OPEN_PICKERS = [Pickers.ZOOM, Pickers.CUT, Pickers.IMAGE];

const availableBrushSize = [
    1, 3, 5, 7, 9
]

const availableMarkerSize = [
    10, 20, 30, 40, 50
]

// an ext-row button's width (its icon buttons are 47-50 wide)
const EXT_BUTTON_WIDTH = 50;

const ButtonSpacer = (props) => (<Spacer key={16} width={props.width || 23} />);

// gap: the space between buttons (default: by screen width)
function spread(btns, gap) {
    return (<Fragment>
        <ButtonSpacer width={gap} />
        {btns.map((item, i) => (
            item && <Fragment key={i}>
                {item}
                <ButtonSpacer width={gap ?? (isScreenNarrow() ? 15 : 23)} />
            </Fragment>
        ))}
    </Fragment>);
}


function EditorToolbar({
    windowSize,
    fontSize4Toolbar,
    onGoBack,
    onPrint,
    onUndo,
    onRedo,
    canUndo,
    canRedo,
    eraseMode,
    onEraser,
    onTextMode,
    onImageMode,
    onAudioMode,
    onRulerMode,
    onAddImageFromCamera,
    onAddImageFromGallery,
    onMarkerMode,
    onTableMode,
    onCutMode,
    onFillMode,
    TableActions,
    onBrushMode,
    onVoiceMode,
    onZoomIn,
    onZoomOut,
    onSelectMarkerSize,
    onSelectBrushSize,
    onSelectColor,
    onSelectTextSize,
    onAddAudio,

    isTextMode,
    isImageMode,
    isAudioMode,
    isBrushMode,
    isMarkerMode,
    isTableMode,
    isVoiceMode,
    isRulerMode,
    isCutMode,
    isFillMode,
    Table,
    fontSize,

    brushColor,
    markerColor,
    rulerColor,
    textColor,
    tableColor,
    fillColor,
    cutShape,
    onSelectCutShape,
    strokeWidth,
    markerWidth,

    sideMargin,
    maxFloatingHeight,
    onToolBarDimensionsChange,
    onSelectTextAlignment,
    textAlignment,
    showCenterTextAlignment,
    onSelectFont,
    textFont,
    textBold,
    textItalic,
    textUnderline,
    onSelectTextBold,
    onSelectTextItalic,
    onSelectTextUnderline,

    onMicPress,
    onSpeakPress,
    isRecording,
    isSpeaking,

}, ref) {
    const [showPicker, setShowPicker] = useState(false);
    const [showPickerType, setShowPickerType] = useState(Pickers.NONE);
    const [previousPickerType, setPreviousPickerType] = useState(undefined)

    const [showExtMenu, setShowExtMenu] = useState(false);
    // the color menu was opened from the top row's color button (not from an ext-row tool like fill)
    const [colorFromTopRow, setColorFromTopRow] = useState(false);
    const [toolbarHeight, setToolbarHeight] = useState(dimensions.toolbarHeight);

    const [menuHeight, setMenuHeight] = useState(0);

    const featuresRef = useRef(getFeaturesSetting());

    const kbLanguage = useKeyboardLanguage();


    const [tableCols, setTableCols] = useState(Table ? Table.verticalLines.length - 1 : 3);
    const [tableRows, setTableRows] = useState(Table ? Table.horizontalLines.length - 1 : 3);

    // the top row (two rows on a narrow screen) - its menus open right below it, over the ext row
    const topRowsHeight = (windowSize?.width < 500 ? 2 : 1) * dimensions.toolbarHeight;
    const pickerOnTopRow = showPickerType === Pickers.TEXT || showPickerType === Pickers.BRUSH ||
        (showPickerType === Pickers.COLOR && colorFromTopRow) ||
        (showPickerType === Pickers.ZOOM && windowSize?.width < 500);
    const pickerTop = pickerOnTopRow ? topRowsHeight : toolbarHeight;

    useEffect(() => {
        // the part of the menu that hangs below the toolbar
        onToolBarDimensionsChange(toolbarHeight, Math.max(0, menuHeight - (toolbarHeight - pickerTop)))
    }, [menuHeight, toolbarHeight, pickerTop]);

    useEffect(() => {
        if (Table) {
            setTableCols(Table.verticalLines.length - 1);
            setTableRows(Table.horizontalLines.length - 1);
        }
    }, [Table]);

    const setColumns = (value) => {
        if (value >= 1) {
            TableActions.setRowsOrColumns(value, true);
            setTableCols(value);
            trace("set cols", value)
        }
    }
    const setRows = (value) => {
        if (value >= 1) {
            TableActions.setRowsOrColumns(value, false);
            setTableRows(value);
        }
    }


    fontSize = fontSize || 25;
    // strokeWidth = strokeWidth || 1;
    // color = color || colors.black;
    windowSize = windowSize || { width: 500 }

    isScreenNarrow = () => {
        return windowSize?.width < 500;
    }
    isLandscape = () => windowSize?.width > windowSize?.height;


    useImperativeHandle(ref, () => ({
        closePicker: () => {
            setShowPicker(false);
            setMenuHeight(0);
        },
        openImageSubMenu: () => {
            setShowPickerType(Pickers.IMAGE);
            setMenuHeight(70)
            setShowPicker(true);
        },
        openExtMenu: () => {
            setShowExtMenu(true);
        }

    }));


    useEffect(() => {
        setToolbarHeight(
            isScreenNarrow() ? (showExtMenu ? 3 : 2) * dimensions.toolbarHeight
                : (
                    showExtMenu ? 2 * dimensions.toolbarHeight : dimensions.toolbarHeight
                )
        )
    }, [showExtMenu, windowSize])

    onModeButtonClick = useCallback((type, height) => {
        trace("mode button click", type, height )
        if (type === Pickers.FILL && isFillMode) {
            // the fill tool's only option is its color: open the color menu directly. Switching the
            // picker type to FILL first would make that call see a stale COLOR type and only toggle
            // an invisible FILL menu, so the colors opened on the second tap
            onSelectButtonClick(Pickers.COLOR, false, height);
            return;
        }
        let pickerTypeChanged = false;
        if (type !== showPickerType) {
            pickerTypeChanged = (showPickerType != Pickers.NONE);
            // zoom, select and image menus open by themselves - leaving them should not open the next mode's menu
            if (AUTO_OPEN_PICKERS.includes(showPickerType)) {
                setShowPicker(false);
                setMenuHeight(0);
                pickerTypeChanged = false;
            }
            setShowPickerType(type);
            //pickerTypeChanged = true;
        }

        const checkPickerChange = () => {
            if (!pickerTypeChanged) setShowPicker(oldVal => {
                if (!oldVal) {
                    setMenuHeight(height);
                } else {
                    setMenuHeight(0);
                }
                return !oldVal
            });
        }

        switch (type) {
            case Pickers.TEXT:
                if (isTextMode) {
                    checkPickerChange()
                } else {
                    onTextMode();
                }
                break;
            case Pickers.BRUSH:
                if (isBrushMode) {
                    checkPickerChange()
                } else {
                    onBrushMode();
                }
                break;
            case Pickers.TABLE:
                if (isTableMode) {
                    checkPickerChange()
                } else {
                    // onTableMode is async: it resolves to whether the page has a table
                    Promise.resolve(onTableMode()).then(tableExists => {
                        if (!tableExists) {
                            setMenuHeight(height);
                            setShowPicker(true);
                        }
                    });
                }
                break;
            case Pickers.MARKER:
                if (isMarkerMode) {
                    checkPickerChange()
                } else {
                    onMarkerMode();
                }
                break;
            case Pickers.IMAGE:
                if (isImageMode) {
                    checkPickerChange()
                } else {
                    onImageMode();
                }
                break;
            case Pickers.AUDIO:
                if (!isAudioMode) {
                    //     if (!pickerTypeChanged) setShowPicker(oldVal => !oldVal);
                    // } else {
                    onAudioMode();
                    //  setShowPicker(true);
                }
                break;
            case Pickers.VOICE:
                if (!isVoiceMode) {
                    onVoiceMode();
                }
                break;
            case Pickers.RULER:
                if (isRulerMode) {
                    checkPickerChange()
                } else {
                    onRulerMode();
                }
                break;
            case Pickers.CUT:
                if (isCutMode) {
                    checkPickerChange()
                } else {
                    onCutMode();
                    // show the selection-shape options
                    setMenuHeight(height);
                    setShowPicker(true);
                }
                break;
            case Pickers.FILL:
                // (in fill mode, the tap opened the color menu above)
                onFillMode();
                break;
        }
    }, [isVoiceMode, isTextMode, isBrushMode, isTableMode, isImageMode, isAudioMode, isMarkerMode, isRulerMode, isCutMode, isFillMode, showPickerType, showPicker]);


    onSelectButtonClick = useCallback((type, preservePrevious, height, fromTopRow = false) => {
        if (type === Pickers.COLOR) setColorFromTopRow(fromTopRow);
        if (showPickerType === type) {
            setShowPicker(oldVal => {
                if (setMenuHeight) {
                    trace("set menu height", oldVal ? 0 : height)
                    setMenuHeight(oldVal ? 0 : height)
                }
                return !oldVal
            });

        } else {
            if (preservePrevious && showPicker) {
                setPreviousPickerType(showPickerType);
            } else {
                setPreviousPickerType(undefined);
            }
            setShowPickerType(type);
            setShowPicker(true);

            if (type == Pickers.SPEAK_DICTATE) {
                onTextMode()
            }

            if (setMenuHeight) {
                setMenuHeight(height)
            }
        }
    }, [showPickerType, showPicker]);


    const { rtl } = getRowDirections();

    let toolbarSideMargin = sideMargin > 70 ? 70 : sideMargin;
    if (windowSize && windowSize.width - 2 * toolbarSideMargin < 300) {
        toolbarSideMargin = 100;
    }

    const availablePickerWidth = windowSize ? windowSize.width - 2 * toolbarSideMargin : 500;
    let colorButtonsSize = windowSize ? (windowSize.width - 2 * toolbarSideMargin) / (availableColorPicker.length * 1.4) : 50;

    if (isScreenNarrow()) {
        colorButtonsSize *= 2;
    }

    let previewFontSize = fontSize4Toolbar(fontSize);
    let previewFontSizePlus = false;
    if (previewFontSize > dimensions.toolbarHeight - 5) {
        previewFontSizePlus = true;
        previewFontSize = dimensions.toolbarHeight - 5;
    }

    const rullerBtn = <IconButton testID="toolbar-ruler-btn" onPress={() => onModeButtonClick(Pickers.RULER, 70)} color={rulerColor}
        iconType="svg" icon="line-tool" size={49} iconSize={45} selected={isRulerMode} ensureContrast={true} />;



    const extMenu = []

    if (featuresRef.current.includes(FEATURES.marker)) {
        extMenu.push(<IconButton testID="toolbar-marker-btn" onPress={() => onModeButtonClick(Pickers.MARKER, 70)} color={markerColor}
            iconType="MDI" icon="marker" size={50} iconSize={45} selected={isMarkerMode} ensureContrast={true} />
        )
    }

    if (featuresRef.current.includes(FEATURES.image)) {
        extMenu.push(<IconButton testID="toolbar-image-btn" onPress={() => onModeButtonClick(Pickers.IMAGE, 70)
        } color={semanticColors.editPhotoButton}
            icon={"image"} size={47} iconSize={45} selected={isImageMode} />)
    }
    if (featuresRef.current.includes(FEATURES.voice)) {
        extMenu.push(<IconButton testID="toolbar-audio-btn" onPress={() => onModeButtonClick(Pickers.AUDIO, 70)
        } color={semanticColors.editPhotoButton}
            //iconType="MI" icon={"multitrack-audio"} 
            //iconType="Ionicons" icon={"recording-outline"}
            iconType="svg" icon={"audio-mode"}
            size={47} iconSize={45} selected={isAudioMode} />)
    }

    if (featuresRef.current.includes(FEATURES.table)) {

        extMenu.push(< IconButton testID="toolbar-table-btn" onPress={() => onModeButtonClick(Pickers.TABLE, isScreenNarrow() ? 160 : 80)
        } color={Table ? Table.color : tableColor}
            iconType="MDI" icon="table-large" size={47} iconSize={42} selected={isTableMode} ensureContrast={true} />)
    }
    if (featuresRef.current.includes(FEATURES.ruler)) {
        extMenu.push(rullerBtn);
    }
    if (isFeatureReleased(FEATURES.fill) && featuresRef.current.includes(FEATURES.fill)) {
        extMenu.push(<IconButton testID="toolbar-fill-btn" onPress={() => onModeButtonClick(Pickers.FILL, 70)} color={fillColor}
            iconType="MDI" icon="format-color-fill" size={49} iconSize={45} selected={isFillMode} ensureContrast={true} />);
    }
    if (isFeatureReleased(FEATURES.cut) && featuresRef.current.includes(FEATURES.cut)) {
        extMenu.push(<IconButton testID="toolbar-cut-btn" onPress={() => onModeButtonClick(Pickers.CUT, 70)} color={semanticColors.editPhotoButton}
            iconType="MDI" icon="content-cut" size={49} iconSize={42} selected={isCutMode} />);
    }

    const speakDictateEnabled = getSetting(KB_SPEAK_DICTATE.name, KB_SPEAK_DICTATE.yes) === KB_SPEAK_DICTATE.yes;
    const speakDictateToolbar = getSetting(SPEAK_DICTATE_MODE.name, SPEAK_DICTATE_MODE.floating) === SPEAK_DICTATE_MODE.toolbar;
    if (speakDictateEnabled && speakDictateToolbar) {
        extMenu.push(<IconButton onPress={() => onSelectButtonClick(Pickers.SPEAK_DICTATE, false, 55)}
            iconType="Ionicons" icon="chatbubble-ellipses" size={47} iconSize={40}
            color={isRecording || isSpeaking ? '#FF3B30' : semanticColors.editPhotoButton}
            selected={showPickerType === Pickers.SPEAK_DICTATE && showPicker} />);
    }

    if (featuresRef.current.includes(FEATURES.print)) {
        extMenu.push(<IconButton testID="toolbar-print-btn" accessibilityLabel={translate("BtnPrint")} onPress={onPrint}
            color={semanticColors.editPhotoButton} iconType="MDI" icon="printer" size={49} iconSize={45} />);
    }

    const zoomBtn = <IconButton testID="toolbar-zoom-btn" onPress={() => onSelectButtonClick(Pickers.ZOOM, false, 55, isScreenNarrow())} color={semanticColors.editPhotoButton}
        icon="zoom-in" size={50} iconSize={45} />;
    if (extMenu.length > 0 && !isScreenNarrow()) {
        extMenu.push(zoomBtn);
    }

    const modesMenu = [
        <IconButton key={11} testID="toolbar-text-btn" onPress={() => onModeButtonClick(Pickers.TEXT, 110)} icon={translate("A")} isText={true} selected={isTextMode}
            color={textColor} size={55} iconSize={rtl ? 45 : 40} ensureContrast={true}
        />,
        <IconButton key={13} testID="toolbar-brush-btn" onPress={() => onModeButtonClick(Pickers.BRUSH, 70)} icon={"edit"} size={55}
            color={brushColor} iconSize={45} selected={isBrushMode} ensureContrast={true} />,
        <IconButton testID="toolbar-color-btn" onPress={() => onSelectButtonClick(Pickers.COLOR, true, 70, true)} iconType="MI" icon={"color-lens"}
            size={55} iconSize={45} color={semanticColors.editPhotoButton} />,
        isScreenNarrow() && extMenu.length > 0 ? zoomBtn : null,
        extMenu.length > 0 ? <IconButton testID="toolbar-more-btn" onPress={() => setShowExtMenu(currVal => !currVal)} iconType="MI" icon={showExtMenu ? "expand-less" : "expand-more"}
            size={45} color={semanticColors.editPhotoButton} /> : zoomBtn,
    ].filter(Boolean)

    // calc preview-window position: (width 120)
    // const folderUndoRedo = 55 * 3 + 23 * 2;
    // const modesButton = 55 * 5 + 23 * 4;
    const previewOffset = isScreenNarrow() ? 0 :
        windowSize.width / 2 - 60;
    //(windowSize.width - folderUndoRedo - modesButton) / 2 - 60 + folderUndoRedo;

    const colorByMode = IIF(semanticColors.addButton,
        [isTextMode, textColor],
        [isBrushMode, brushColor],
        [isMarkerMode, markerColor],
        [isRulerMode, rulerColor],
        [isTableMode, tableColor],
        [isFillMode, fillColor])


    {/* Toolbar */ }
    return <View style={{
        width: '100%',
        height: toolbarHeight, backgroundColor: semanticColors.subTitle,
        zIndex: 30
    }} >

        {/** Left side toolbar */}
        <View style={{
            direction: rtl,
            position: 'absolute',
            height: dimensions.toolbarHeight,
            left: 0,
            right: 0,
            flexDirection: rtl ? "row" : "row-reverse",
            alignItems: 'center',
            //justifyContent:"flex-end"
        }}>
            <IconButton testID="toolbar-folder-btn" onPress={onGoBack} color={semanticColors.editPhotoButton} icon="folder" size={55} iconSize={45} />
            <Spacer width={45} />
            <IconButton testID="toolbar-undo-btn" onPress={onUndo} color={canUndo ? semanticColors.editPhotoButton : semanticColors.InactiveModeButton} iconType="MDI" icon={rtl ? "undo" : "redo"} size={55} />
            <Spacer width={23} />
            <IconButton testID="toolbar-redo-btn" onPress={onRedo} color={canRedo ? semanticColors.editPhotoButton : semanticColors.InactiveModeButton} iconType="MDI" icon={rtl ? "redo" : "undo"} size={55} />
            <Spacer width={23} />
            {getEraserIcon(onEraser, 50, eraseMode ? 'black' : semanticColors.editPhotoButton, eraseMode, 25)}
            { /* text size preview */}
            <View style={[{
                position: 'absolute',
                top: 0,
                width: 120,
                height: dimensions.toolbarHeight,
                backgroundColor: 'transparent',
                justifyContent: 'center',
                alignItems: 'center',
                alignContent: 'center',
            },
            //isScreenNarrow() ? { left: 0 } :
            { [rtl ? "right" : "left"]: previewOffset }
            ]} >
                {
                    isTextMode ?
                        <View

                        >
                            < AppText
                                style={
                                    [
                                        {
                                            fontSize: previewFontSize,
                                            width: "100%",
                                            padding:3,
                                            lineHeight: previewFontSize + 8,
                                            color: textColor,
                                            textAlignVertical: 'center'
                                        },
                                        textFont ? { fontFamily: textFont } : {}
                                    ]
                                    //,rtl ? {} : { fontWeight: 'bold' }]
                                }
                            >{kbLanguage === "he" ? "אבג" : kbLanguage === "ar" ? "أبج" : "ABC"}</AppText>
                            {previewFontSizePlus &&
                                <View style={[{
                                    position: 'absolute',
                                    top: 0,
                                    flex: 1,
                                    justifyContent: "center",
                                    alignItems: "center",
                                    alignContent: "center"

                                }, rtl ? { left: -25 } : { right: -25 }]}><AppText
                                    style={{
                                        fontSize: 35,
                                        color: textColor,
                                    }}>+</AppText>
                                </View>}
                        </View> :
                        !isImageMode && !isTableMode && !isCutMode && !isFillMode && (isMarkerMode ?
                            <MarkerStroke color={colorByMode}
                                strokeWidth={markerWidth} />
                            :
                            getSvgIcon('doodle', 55, colorByMode, strokeWidth * .8))
                }
            </View>


            {/** right side top toolbar */}
            <View style={[{
                direction: rtl,
                position: 'absolute',
                [rtl ? "right" : "left"]: 0,
                height: dimensions.toolbarHeight,
                flexDirection: rtl ? "row-reverse" : "row",
                alignItems: 'center',
            }, isScreenNarrow() ?
                { top: dimensions.toolbarHeight } :
                { top: 0 }
            ]} >
                {spread(modesMenu)}
            </View>
        </View >
        {/** bottom toolbar */}
        {showExtMenu && (isScreenNarrow() ?
            // a phone: the row fits the screen - tighter gaps, and it scrolls when there are still too many tools
            <ScrollView horizontal showsHorizontalScrollIndicator={false}
                style={{ position: 'absolute', left: 0, width: windowSize.width, height: dimensions.toolbarHeight, top: 2 * dimensions.toolbarHeight }}
                contentContainerStyle={{ flexDirection: rtl ? "row-reverse" : "row", alignItems: 'center', minWidth: windowSize.width }}>
                {spread(extMenu, Math.max(4, Math.min(15, (windowSize.width - extMenu.length * EXT_BUTTON_WIDTH) / (extMenu.length + 1))))}
            </ScrollView> :
            <View style={{
                position: 'absolute', direction: rtl,
                [rtl ? "right" : "left"]: 0,
                height: dimensions.toolbarHeight,
                flexDirection: rtl ? "row-reverse" : "row",
                alignItems: 'center',
                top: dimensions.toolbarHeight,
            }} >
                {spread(extMenu)}
            </View>)}
        {/**Side menu */}
        < View style={[{ position: "absolute", flexDirection: "column", top: 250, width: 45 },
        rtl ? { right: 0 } : { left: 0 }]
        }>
        </View >

        <MyColorPicker
            open={showPickerType === Pickers.COLOR && showPicker}
            top={pickerTop}
            width={availablePickerWidth}
            color={eraseMode ? undefined : colorByMode}
            isScreenNarrow={isScreenNarrow()}
            onSelect={(color) => {
                onSelectColor(color);
                if (previousPickerType) {
                    setShowPickerType(previousPickerType)
                } else {
                    setShowPicker(false);
                }
            }}
            onHeightChanged={(height) => {
                trace("color height ", height)
                setMenuHeight(height)
            }}
            maxHeight={maxFloatingHeight}
        />

        <TextSizePicker
            open={showPickerType === Pickers.TEXT && showPicker}
            top={pickerTop}
            width={availablePickerWidth}
            size={fontSize}
            fontSize4Toolbar={fontSize4Toolbar}
            color={textColor}
            isScreenNarrow={isScreenNarrow()}
            onSelect={(size, keepOpen) => {
                onSelectTextSize(size);
                if (!keepOpen)
                    setShowPicker(false);
            }}
            onHeightChanged={(height) => {
                trace("Text height ", height)
                setMenuHeight(height)
            }}
            maxHeight={maxFloatingHeight}
            onSelectTextAlignment={onSelectTextAlignment}
            textAlignment={textAlignment}
            showCenterTextAlignment={showCenterTextAlignment}
            onSelectFont={onSelectFont}
            textFont={textFont}
            textBold={textBold}
            textItalic={textItalic}
            textUnderline={textUnderline}
            onSelectTextBold={onSelectTextBold}
            onSelectTextItalic={onSelectTextItalic}
            onSelectTextUnderline={onSelectTextUnderline}
        />

        {/*View for selecting brush size*/}
        <FadeInView height={(showPickerType === Pickers.BRUSH || showPickerType === Pickers.RULER) && showPicker ? menuHeight : 0} style={[styles.pickerView, { top: pickerTop, left: 0, right: 0 }]}>
            <View style={{ flexDirection: 'row', width: '100%', bottom: 0, justifyContent: 'space-evenly', alignItems: 'center' }}>
                {
                    availableBrushSize.map((size, i) => <BrushSizePicker
                        color={brushColor}
                        brushSize={size}
                        size={colorButtonsSize}
                        key={"" + i}
                        onPress={(brushSize) => {
                            onSelectBrushSize(brushSize);
                            setShowPicker(false);
                        }}
                        selectedStrokeWidth={strokeWidth}
                        isScreenNarrow={isScreenNarrow()} />)
                }
            </View>
        </FadeInView>

        {/*View for zoom*/}
        <FadeInView height={showPickerType === Pickers.ZOOM && showPicker ? menuHeight : 0} style={[styles.pickerView, { top: pickerTop, left: '35%', right: '35%' }]}>
            <View style={{ flexDirection: 'row', width: '100%', bottom: 0, justifyContent: 'space-evenly', alignItems: 'center' }}>
                <IconButton onPress={onZoomOut} icon={"zoom-out"} size={55} iconSize={45} />
                <IconButton onPress={onZoomIn} icon={"zoom-in"} size={55} iconSize={45} />
            </View>
        </FadeInView>

        {/*View for speak/dictate*/}
        <FadeInView height={showPickerType === Pickers.SPEAK_DICTATE && showPicker ? menuHeight : 0} style={[styles.pickerView, { top: toolbarHeight, left: '30%', right: '30%' }]}>
            <View style={{ flexDirection: 'row', width: '100%', bottom: 0, justifyContent: 'space-evenly', alignItems: 'center' }}>
                <IconButton onPress={onMicPress} iconType="Ionicons" icon="mic"
                    size={55} iconSize={40} color={isRecording ? '#FF3B30' : '#007AFF'} />
                <IconButton onPress={onSpeakPress} iconType="Ionicons" icon="volume-high"
                    size={55} iconSize={40} color={isSpeaking ? '#FF9500' : '#34C759'} />
            </View>
        </FadeInView>

        {/*View for add image*/}
        <FadeInView height={showPickerType === Pickers.IMAGE && showPicker ? menuHeight : 0} style={[styles.pickerView, { top: toolbarHeight, left: '35%', right: '35%' }]}>
            <View style={{ flexDirection: 'row', width: '100%', bottom: 0, justifyContent: 'space-evenly', alignItems: 'center' }}>
                <IconButton onPress={onAddImageFromGallery} icon={"new-image"} size={55} iconSize={45} iconType="svg" color="black" />
                <IconButton onPress={onAddImageFromCamera} icon={"new-camera"} size={55} iconSize={45} iconType="svg" color="black" />
            </View>
        </FadeInView>

        {/*View for cut selection shape*/}
        <FadeInView height={showPickerType === Pickers.CUT && showPicker ? menuHeight : 0} style={[styles.pickerView, { top: toolbarHeight, left: '35%', right: '35%' }]}>
            <View style={{ flexDirection: 'row', width: '100%', bottom: 0, justifyContent: 'space-evenly', alignItems: 'center' }}>
                <IconButton testID="cut-shape-rect" onPress={() => { onSelectCutShape("rect"); setShowPicker(false); setMenuHeight(0); }}
                    iconType="MDI" icon="select" size={55} iconSize={45} selected={cutShape === "rect"} color={semanticColors.editPhotoButton} />
                <IconButton testID="cut-shape-lasso" onPress={() => { onSelectCutShape("lasso"); setShowPicker(false); setMenuHeight(0); }}
                    iconType="MDI" icon="lasso" size={55} iconSize={45} selected={cutShape === "lasso"} color={semanticColors.editPhotoButton} />
            </View>
        </FadeInView>

        {/*View for Audio*/}
        {/* <FadeInView height={showPickerType === Pickers.AUDIO && showPicker ? menuHeight : 0} style={[styles.pickerView, { top: toolbarHeight, left: '35%', right: '35%' }]}>
            <View style={{ flexDirection: 'row', width: '100%', bottom: 0, justifyContent: 'space-evenly', alignItems: 'center' }}>
                <RecordButton audioFile={currAudio} size={45} backgroundColor="red" height={55} revision={1} onNewAudioFile={(filePath)=>{
                    setCurrAudio(filePath);
                    onAddAudio(filePath);
                }}/>
            </View>
        </FadeInView> */}

        {/*View for selecting marker size*/}
        <FadeInView height={showPickerType === Pickers.MARKER && showPicker ? menuHeight : 0} style={[styles.pickerView, { top: pickerTop, left: 0, right: 0 }]}>

            <View style={{ flexDirection: 'row', width: '100%', bottom: 0, justifyContent: 'space-evenly', alignItems: 'center' }}>
                {
                    availableMarkerSize.map((size, i) => (<TouchableOpacity
                        key={i}
                        style={{ width: 50, height: 50 }}
                        onPress={() => {
                            onSelectMarkerSize(size);
                            setShowPicker(false);
                        }} >
                        <MarkerStroke color={markerColor} strokeWidth={size} />
                        {size === markerWidth && <View style={{ position: "absolute", bottom: 0, height: 8, width: 8, left: 21, borderRadius: 4, backgroundColor: markerColor }} />}
                    </TouchableOpacity>
                    ))
                }
            </View>
        </FadeInView>

        {/*View for selecting Table options*/}
        <FadeInView
            height={showPickerType === Pickers.TABLE && showPicker ? menuHeight : 0}
            style={[
                styles.pickerView,
                {
                    flexDirection: "row-reverse", top: toolbarHeight, left: 0, right: 0,
                    justifyContent: "space-evenly", alignItems: "center", flexWrap: "wrap"
                }
            ]}>
            <ToolbarGroup width={180} height={dimensions.toolbarHeight}>
                <NumberSelector direction={"row-reverse"} value={tableRows} setValue={setRows} icon="table-rows" />
            </ToolbarGroup>
            <ToolbarGroup width={180} height={dimensions.toolbarHeight}>
                <NumberSelector direction={"row-reverse"} value={tableCols} setValue={setColumns} icon="table-rows" rotateDeg={90} />
            </ToolbarGroup>

            <ToolbarGroup width={100} height={dimensions.toolbarHeight}>
                {
                    [2, 5, 8].map((borderWidth, i) => (<LineWidthSelector
                        height={40}
                        key={i}
                        borderWidth={borderWidth}
                        Table={Table}
                        TableActions={TableActions}
                        tableCols={tableCols} tableRows={tableRows}
                        color={Table ? Table.color : tableColor}
                    />))
                }
            </ToolbarGroup>

            <ToolbarGroup width={100} height={dimensions.toolbarHeight}>
                {
                    ["0,0", "2,2", "4,2"].map((style, i) => (<LineStyleSelector
                        height={40}
                        key={i}
                        style={style == "0,0" ? undefined : style}
                        Table={Table}
                        TableActions={TableActions}
                        color={Table ? Table.color : tableColor}
                    />))
                }
            </ToolbarGroup>

            <ToolbarGroup width={130} height={dimensions.toolbarHeight} onPress={() => {
                if (Table) {
                    TableActions.delete(Table.id);
                } else {
                    TableActions.addTable(tableCols, tableRows, tableColor, 2);
                }
            }}>
                <AppText style={{ fontSize: 20, color: semanticColors.actionButton }}>{translate(Table ? "DeleteTableCaption" : "ShowTableCaption")}</AppText>
                <MyIcon info={{ type: "MI", color: semanticColors.actionButton, name: Table ? "delete-forever" : "add", size: 35 }} />
            </ToolbarGroup>
        </FadeInView>

    </View >
}


function NumberSelector({ value, setValue, icon, direction, rotateDeg }) {
    return (
        <View style={{ flexDirection: direction, width: '100%', alignItems: "center", justifyContent: "center" }}>
            <IconButton icon="remove" size={45} onPress={() => setValue(value - 1)} color={semanticColors.actionButton} />
            <Spacer width={5} />
            <View>
                <Text allowFontScaling={false} style={{ fontSize: 20, textAlign: "center", justifyContent: "center", color: semanticColors.actionButton }}>
                    {value || 1}
                </Text>
                <MyIcon info={{ type: "MI", name: icon, size: 35, color: semanticColors.actionButton }} style={rotateDeg && { transform: [{ rotate: rotateDeg + 'deg' }] }} />
                <Spacer height={7} />
            </View>
            <Spacer width={5} />
            <IconButton icon="add" size={50} onPress={() => setValue(value + 1)} color={semanticColors.actionButton} />
        </View>
    )
}

function ToolbarGroup({ width, height, children, onPress }) {
    const style = {
        flexDirection: "row",
        justifyContent: "space-evenly",
        alignItems: "center",
        backgroundColor: semanticColors.mainAreaBG,
        borderRadius: 5,
        width,
        height,
        //backgroundColor: "#EBECEF", 
        margin: 4,
        borderRadius: 10
    }
    if (onPress) {
        return <TouchableOpacity style={style} onPress={onPress}>{children}</TouchableOpacity>
    }
    return <View style={style}>{children}</View>
}

function LineWidthSelector({ borderWidth, color, Table, TableActions, tableCols, tableRows, height }) {
    return <TouchableOpacity testID={`table-width-${borderWidth}`} style={{ height, width: 20, alignItems: "center" }} onPress={() => {
        //add table
        if (!Table) {
            TableActions.addTable(tableCols, tableRows, color, borderWidth, "0,0");
        } else {
            TableActions.setBorderWidth(borderWidth);
        }
    }}>
        <View style={{ backgroundColor: color, height, width: borderWidth }} />
    </TouchableOpacity>
}

function LineStyleSelector({ tableCols, tableRows, style, Table, TableActions, color, height }) {
    return <TouchableOpacity style={{ height, width: 20, alignItems: "center" }} onPress={() => {
        //add table
        if (!Table) {
            TableActions.addTable(tableCols, tableRows, color, 2, style);
        } else {
            TableActions.setBorderStyle(style);
        }
    }}>
        <Svg viewBox={"0 0 3 " + height}>
            <Line x1="0" y1="0" x2="0" y2={height + ""} stroke={color} strokeWidth="3" strokeDasharray={style} />
        </Svg>
    </TouchableOpacity>
}
const styles = StyleSheet.create({
    pickerView: {
        flexDirection: 'row',
        position: 'absolute',
        backgroundColor: 'white',
        zIndex: 99999,
        left: 0,
        borderColor: 'gray',
        borderWidth: 1
    }
}
);


export default forwardRef(EditorToolbar);
